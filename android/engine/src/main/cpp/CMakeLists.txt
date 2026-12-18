cmake_minimum_required(VERSION 3.22.1)
project(dsh_node_engine LANGUAGES CXX)

set(ENGINE_NODE_LIB "${CMAKE_CURRENT_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/libnode.so")
if(NOT EXISTS "${ENGINE_NODE_LIB}")
  message(FATAL_ERROR "Missing prebuilt Node runtime: ${ENGINE_NODE_LIB} (run scripts/build-local-engine.mjs)")
endif()

add_library(libnode SHARED IMPORTED)
set_target_properties(libnode PROPERTIES IMPORTED_LOCATION "${ENGINE_NODE_LIB}")

add_library(dsh_node_engine SHARED dsh_node_engine.cpp)
target_compile_features(dsh_node_engine PRIVATE cxx_std_17)
target_compile_options(dsh_node_engine PRIVATE -fexceptions -Wall -Wextra)
target_link_libraries(dsh_node_engine libnode log)
