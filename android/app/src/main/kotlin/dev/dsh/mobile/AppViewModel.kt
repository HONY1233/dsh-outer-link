package dev.dsh.mobile

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import dev.dsh.mobile.core.model.ImageAttachmentRef
import dev.dsh.mobile.core.model.ModelSelection
import dev.dsh.mobile.core.model.QuestionAnswerItem
import dev.dsh.mobile.core.model.SessionRow
import dev.dsh.mobile.core.model.Workspace
import dev.dsh.mobile.data.AppState
import dev.dsh.mobile.data.SessionRepository
import kotlinx.coroutines.flow.StateFlow

/** Thin facade so screens never touch the repository's coroutine details. */
class AppViewModel(private val repository: SessionRepository) : ViewModel() {
    val state: StateFlow<AppState> = repository.state

    fun pair(uri: String, baseUrl: String) = repository.pair(uri, baseUrl)
    fun unpair() = repository.unpair()
    fun beginAddHost() = repository.beginAddHost()
    fun cancelAddHost() = repository.cancelAddHost()
    fun switchHost(deviceId: String) = repository.switchHost(deviceId)
    fun forgetHost(deviceId: String) = repository.forgetHost(deviceId)
    fun renameHost(deviceId: String, alias: String) = repository.renameHost(deviceId, alias)
    fun refreshSessions() = repository.refreshSessions()
    fun createSession() = repository.createSession()
    fun createSessionIn(workspaceId: String?) = repository.createSession(workspaceId)
    fun openSession(row: SessionRow) = repository.openSession(row)
    fun openSessionById(sessionId: String) = repository.openSessionById(sessionId)
    fun closeSession() = repository.closeSession()
    fun loadOlder() = repository.loadOlder()
    fun searchSessions(query: String) = repository.searchSessions(query)
    fun clearSearch() = repository.clearSearch()
    fun renameSession(sessionId: String, title: String) = repository.renameSession(sessionId, title)
    fun clearRenameError() = repository.clearRenameError()
    fun loadModels(force: Boolean = false) = repository.loadModels(force)
    fun selectModel(selection: ModelSelection) = repository.selectModel(selection)
    fun send(text: String, mode: String = "auto") = repository.send(text, mode)
    fun cancel() = repository.cancel()

    fun refreshWorkspaces() = repository.refreshWorkspaces()
    fun openWorkspace(workspace: Workspace) = repository.openWorkspace(workspace)
    fun browseWorkspace(path: String) = repository.browseWorkspace(path)
    fun closeWorkspaceBrowser() = repository.closeWorkspaceBrowser()
    fun openWorkspaceFile(path: String) = repository.openWorkspaceFile(path)
    fun closeWorkspaceFile() = repository.closeWorkspaceFile()
    fun addAttachment(name: String?, mime: String?, bytes: ByteArray) =
        repository.addAttachment(name, mime, bytes)
    fun removeDraftImage(index: Int) = repository.removeDraftImage(index)
    fun removeDraftFile(index: Int) = repository.removeDraftFile(index)
    fun clearUploadError() = repository.clearUploadError()
    fun loadAttachment(reference: ImageAttachmentRef) = repository.loadAttachment(reference)
    fun loadGit(workspaceId: String) = repository.loadGit(workspaceId)
    fun loadGitDiff(workspaceId: String, path: String, staged: Boolean) =
        repository.loadGitDiff(workspaceId, path, staged)
    fun clearGit() = repository.clearGit()
    fun loadStats() = repository.loadStats()
    fun openTerminal() = repository.openTerminal()
    fun sendTerminal(text: String, submit: Boolean = true) = repository.sendTerminal(text, submit)
    fun closeTerminal() = repository.closeTerminal()
    fun clearTerminalError() = repository.clearTerminalError()
    fun answerApproval(rpcId: String, outcome: String) = repository.answerApproval(rpcId, outcome)
    fun answerQuestion(rpcId: String, answers: List<QuestionAnswerItem>) =
        repository.answerQuestion(rpcId, answers)

    fun loadDevices() = repository.loadDevices()
    fun revoke(deviceId: String) = repository.revoke(deviceId)
    fun setScope(deviceId: String, scope: String) = repository.setScope(deviceId, scope)
    fun setTailnetEnabled(enabled: Boolean) = repository.setTailnetEnabled(enabled)
    fun openTailnetLogin() = repository.openTailnetLogin()

    class Factory(private val container: AppContainer) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            require(modelClass.isAssignableFrom(AppViewModel::class.java)) { "unknown view model $modelClass" }
            return AppViewModel(container.repository) as T
        }
    }
}
