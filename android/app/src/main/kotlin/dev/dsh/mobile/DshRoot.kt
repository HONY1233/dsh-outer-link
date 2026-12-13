package dev.dsh.mobile

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import dev.dsh.mobile.data.AppState
import dev.dsh.mobile.ui.ConversationScreen
import dev.dsh.mobile.ui.PairScreen
import dev.dsh.mobile.ui.SessionsScreen
import dev.dsh.mobile.ui.SettingsScreen

/** Three destinations, derived from the repository state plus one local flag. */
@Composable
fun DshRoot(state: AppState, viewModel: AppViewModel, initialPairUri: String?) {
    var settings by rememberSaveable { mutableStateOf(false) }
    val context = LocalContext.current

    // The ongoing notification and process priority follow the open conversation.
    LaunchedEffect(state.session?.sessionId) {
        val session = state.session
        if (session != null) StreamService.start(context, session.sessionId, session.title)
        else StreamService.stop(context)
    }

    when {
        state.credentials == null -> PairScreen(state, viewModel, initialPairUri)

        state.addingHost -> {
            BackHandler { viewModel.cancelAddHost() }
            PairScreen(state, viewModel, initialPairUri, adding = true)
        }

        state.session != null -> {
            BackHandler { viewModel.closeSession() }
            ConversationScreen(state.session, viewModel)
        }

        settings -> {
            BackHandler { settings = false }
            SettingsScreen(state, viewModel, onBack = { settings = false })
        }

        else -> SessionsScreen(state, viewModel, onSettings = { settings = true })
    }
}
