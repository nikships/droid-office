package ai.factory.droidoffice.data
import ai.factory.droidoffice.core.*
import androidx.datastore.preferences.core.*
import java.io.File
import kotlinx.coroutines.*
import org.junit.*
import org.junit.Assert.*
import org.junit.rules.TemporaryFolder
class ContextSettingsTest {
    @get:Rule val folder = TemporaryFolder()
    private val vault = object : OfficeVault {
        override fun seal(office: PairedOffice, token: String) = "sealed"
        override fun open(office: PairedOffice, sealed: String): ai.factory.droidoffice.net.OfficeAuth? = null
        override fun discard(sealed: String) = Unit
    }
    private suspend fun withStore(block: suspend (OfficeStore, OfficePreferences) -> Unit) {
        val job = SupervisorJob()
        try {
            val prefs = AndroidOfficePreferences(PreferenceDataStoreFactory.create(scope = CoroutineScope(Dispatchers.IO + job)) { File(folder.root, "offices.preferences_pb") })
            block(OfficeStore(prefs, CoroutineScope(Dispatchers.IO + job), vault, Receipts(File(folder.root, "receipts"))), prefs)
        } finally { job.cancelAndJoin() }
    }
    @Test fun contextUsageDefaultsOnAtHalfAndSurvivesReopen() = runBlocking {
        withStore { store, _ -> val s = store.loaded().settings; assertTrue(s.contextMeter); assertEquals(50, s.contextZone); store.settings { it.copy(contextMeter = false, contextZone = 75) } }
        withStore { store, prefs -> val s = store.loaded().settings; assertFalse(s.contextMeter); assertEquals(75, s.contextZone); prefs.edit { it["context_zone"] = "33" } }
        withStore { store, _ -> assertEquals("an unknown zone falls back to the default", ContextMeter.DEFAULT_ZONE, store.loaded().settings.contextZone) }
    }
}
