package ai.factory.droidoffice.core

/**
 * What the Orchestrator's picker names. The server says what its next launch runs on (`choice`); a server
 * that doesn't send it leaves the office default unnamed in words (see [MissionControl.officeDefaultNote]).
 */
object OrchestratorPick {
    /**
     * The model the picker's reasoning slider is drawn for: the owner's pick; else the model the office
     * resolved; else Droid's catalogue default, which is also what an office with no `choice` leaves to
     * guess so the slider stays editable there.
     */
    fun model(pick: String?, choice: OrchestratorChoice?, droidDefault: String?): String? =
        pick ?: choice?.model ?: droidDefault

    /** The effort the owner picked, else the one the office resolved for the next launch. */
    fun effort(pick: String?, choice: OrchestratorChoice?): String? = pick ?: choice?.effort

    /** Shown in place of the slider while the model catalogue can't say which stops its model takes. */
    fun effortNote(effort: String): String = "Reasoning: ${Effort.of(effort)?.label ?: effort}"
}
