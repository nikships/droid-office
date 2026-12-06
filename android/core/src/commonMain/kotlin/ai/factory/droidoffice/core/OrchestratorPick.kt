package ai.factory.droidoffice.core

/**
 * What the Orchestrator's picker names from the server's next-launch choice.
 */
object OrchestratorPick {
    /**
     * The model the picker's reasoning slider is drawn for: the owner's pick; else the model the office
     * resolved; else Droid's catalogue default.
     */
    fun model(pick: String?, choice: OrchestratorChoice, droidDefault: String?): String? =
        pick ?: choice.model ?: droidDefault

    /** The effort the owner picked, else the one the office resolved for the next launch. */
    fun effort(pick: String?, choice: OrchestratorChoice): String? = pick ?: choice.effort

    /** Shown in place of the slider while the model catalogue can't say which stops its model takes. */
    fun effortNote(effort: String): String = "Reasoning: ${Effort.of(effort)?.label ?: effort}"
}
