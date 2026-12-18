#include <android/log.h>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <jni.h>
#include <pthread.h>
#include <string>
#include <unistd.h>
#include <vector>

namespace node {
extern int Start(int argc, char *argv[]);
}

static const size_t MAX_LINE_BYTES = 64 * 1024;

static JavaVM *g_vm = nullptr;
static jclass g_engine_class = nullptr;
static jmethodID g_stdout_mid = nullptr;
static jmethodID g_stderr_mid = nullptr;
static jmethodID g_exit_mid = nullptr;
static std::atomic<bool> g_started{false};

struct StreamArgs {
    int fd;
    bool is_stderr;
};

struct NodeArgs {
    int argc;
    char **argv;
};

static void emit_line(bool is_stderr, const char *line) {
    JNIEnv *env = nullptr;
    bool attached = false;
    if (g_vm->GetEnv(reinterpret_cast<void **>(&env), JNI_VERSION_1_6) != JNI_OK) {
        if (g_vm->AttachCurrentThread(&env, nullptr) != JNI_OK || env == nullptr) return;
        attached = true;
    }
    jstring jline = env->NewStringUTF(line);
    if (jline != nullptr) {
        env->CallStaticVoidMethod(g_engine_class, is_stderr ? g_stderr_mid : g_stdout_mid, jline);
        if (env->ExceptionCheck()) env->ExceptionClear();
        env->DeleteLocalRef(jline);
    }
    if (attached) g_vm->DetachCurrentThread();
}

static void *stream_thread(void *arg) {
    StreamArgs *stream = static_cast<StreamArgs *>(arg);
    const int fd = stream->fd;
    const bool is_stderr = stream->is_stderr;
    delete stream;
    std::string line;
    line.reserve(4096);
    char buf[8192];
    for (;;) {
        ssize_t n = read(fd, buf, sizeof(buf));
        if (n <= 0) break;
        for (ssize_t i = 0; i < n; ++i) {
            const char c = buf[i];
            if (c == '\n') {
                if (line.size() > 0 && line.back() == '\r') line.pop_back();
                if (!line.empty()) emit_line(is_stderr, line.c_str());
                line.clear();
            } else if (line.size() < MAX_LINE_BYTES) {
                line.push_back(c);
            }
        }
        if (line.size() >= MAX_LINE_BYTES) line.clear();
    }
    if (!line.empty()) emit_line(is_stderr, line.c_str());
    close(fd);
    return nullptr;
}

static void *node_thread(void *arg) {
    NodeArgs *node = static_cast<NodeArgs *>(arg);
    const int code = node::Start(node->argc, node->argv);
    JNIEnv *env = nullptr;
    bool attached = false;
    if (g_vm->GetEnv(reinterpret_cast<void **>(&env), JNI_VERSION_1_6) != JNI_OK) {
        if (g_vm->AttachCurrentThread(&env, nullptr) == JNI_OK && env != nullptr) attached = true;
    }
    if (env != nullptr && g_engine_class != nullptr) {
        env->CallStaticVoidMethod(g_engine_class, g_exit_mid, static_cast<jint>(code));
        if (env->ExceptionCheck()) env->ExceptionClear();
    }
    if (attached) g_vm->DetachCurrentThread();
    return nullptr;
}

static int spawn_pipe_reader(int read_fd, bool is_stderr) {
    pthread_t thread;
    auto *args = new StreamArgs{read_fd, is_stderr};
    if (pthread_create(&thread, nullptr, stream_thread, args) != 0) {
        delete args;
        return -1;
    }
    pthread_detach(thread);
    return 0;
}

extern "C" JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM *vm, void *) {
    g_vm = vm;
    return JNI_VERSION_1_6;
}

extern "C" JNIEXPORT jint JNICALL
Java_dev_dsh_mobile_engine_NativeNodeEngine_nativeStart(
        JNIEnv *env,
        jobject thiz,
        jobjectArray arguments,
        jstring work_dir) {
    if (g_started.exchange(true)) return -1;
    if (thiz == nullptr || arguments == nullptr || work_dir == nullptr) return -2;

    jclass clazz = env->GetObjectClass(thiz);
    if (clazz == nullptr) return -2;
    g_engine_class = static_cast<jclass>(env->NewGlobalRef(clazz));
    g_stdout_mid = env->GetStaticMethodID(clazz, "onStdoutLine", "(Ljava/lang/String;)V");
    g_stderr_mid = env->GetStaticMethodID(clazz, "onStderrLine", "(Ljava/lang/String;)V");
    g_exit_mid = env->GetStaticMethodID(clazz, "onEngineExit", "(I)V");
    env->DeleteLocalRef(clazz);
    if (g_engine_class == nullptr || g_stdout_mid == nullptr || g_stderr_mid == nullptr || g_exit_mid == nullptr) {
        if (env->ExceptionCheck()) env->ExceptionClear();
        return -3;
    }

    const char *work = env->GetStringUTFChars(work_dir, nullptr);
    if (work == nullptr) return -4;
    const bool chdir_ok = chdir(work) == 0;
    env->ReleaseStringUTFChars(work_dir, work);
    if (!chdir_ok) return -5;

    const jsize argc = env->GetArrayLength(arguments);
    if (argc < 1) return -6;
    size_t total = 0;
    std::vector<std::string> parts;
    parts.reserve(static_cast<size_t>(argc));
    for (jsize i = 0; i < argc; ++i) {
        auto item = static_cast<jstring>(env->GetObjectArrayElement(arguments, i));
        if (item == nullptr) return -6;
        const char *utf = env->GetStringUTFChars(item, nullptr);
        if (utf == nullptr) {
            env->DeleteLocalRef(item);
            return -6;
        }
        parts.emplace_back(utf);
        total += parts.back().size() + 1;
        env->ReleaseStringUTFChars(item, utf);
        env->DeleteLocalRef(item);
    }
    char *buffer = static_cast<char *>(calloc(total, 1));
    char **argv = static_cast<char **>(calloc(static_cast<size_t>(argc) + 1, sizeof(char *)));
    if (buffer == nullptr || argv == nullptr) {
        free(buffer);
        free(argv);
        return -7;
    }
    char *cursor = buffer;
    for (jsize i = 0; i < argc; ++i) {
        memcpy(cursor, parts[static_cast<size_t>(i)].c_str(), parts[static_cast<size_t>(i)].size());
        argv[i] = cursor;
        cursor += parts[static_cast<size_t>(i)].size() + 1;
    }
    argv[argc] = nullptr;

    int out_pipe[2] = {-1, -1};
    int err_pipe[2] = {-1, -1};
    if (pipe(out_pipe) != 0 || pipe(err_pipe) != 0) {
        if (out_pipe[0] >= 0) { close(out_pipe[0]); close(out_pipe[1]); }
        if (err_pipe[0] >= 0) { close(err_pipe[0]); close(err_pipe[1]); }
        return -8;
    }
    fflush(stdout);
    fflush(stderr);
    setvbuf(stdout, nullptr, _IONBF, 0);
    setvbuf(stderr, nullptr, _IONBF, 0);
    if (dup2(out_pipe[1], STDOUT_FILENO) < 0 || dup2(err_pipe[1], STDERR_FILENO) < 0) {
        close(out_pipe[0]); close(out_pipe[1]);
        close(err_pipe[0]); close(err_pipe[1]);
        return -8;
    }
    close(out_pipe[1]);
    close(err_pipe[1]);
    if (spawn_pipe_reader(out_pipe[0], false) != 0 || spawn_pipe_reader(err_pipe[0], true) != 0) {
        return -9;
    }

    auto *node_args = new NodeArgs{argc, argv};
    pthread_t thread;
    if (pthread_create(&thread, nullptr, node_thread, node_args) != 0) {
        delete node_args;
        return -10;
    }
    pthread_detach(thread);
    return 0;
}
