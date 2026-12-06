package ai.factory.droidoffice.core

import kotlinx.serialization.decodeFromString
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class MissionControlStateTest {
    @Test
    fun officeDefaultNoteNamesTheResolvedModel() {
        assertEquals("Runs on the office default: gpt-6-luna.", MissionControl.officeDefaultNote(known = true, model = "gpt-6-luna"))
        assertEquals("Runs on Droid's own default model.", MissionControl.officeDefaultNote(known = true, model = null))
        assertEquals(MissionControl.OFFICE_DEFAULT_UNKNOWN, MissionControl.officeDefaultNote(known = false, model = null))
    }

    @Test
    fun choiceIsReadWhenTheServerSendsIt() {
        val state = OfficeJson.decodeFromString<OrchestratorState>("""{"settings":{"on":true},"team":[],"choice":{"model":"gpt-6-luna","effort":"low"}}""")
        assertEquals(OrchestratorChoice("gpt-6-luna", "low"), state.choice)
    }

    @Test
    fun anOlderServerSendsNoChoice() {
        val state = OfficeJson.decodeFromString<OrchestratorState>("""{"settings":{"on":true},"team":[]}""")
        assertNull(state.choice)
    }

    @Test
    fun aChoiceWithoutAModelIsDroidsDefault() {
        val state = OfficeJson.decodeFromString<OrchestratorState>("""{"settings":{"on":true},"team":[],"choice":{}}""")
        assertEquals(OrchestratorChoice(), state.choice)
    }
}
