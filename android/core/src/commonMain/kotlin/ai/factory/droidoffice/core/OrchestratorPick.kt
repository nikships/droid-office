package ai.factory.droidoffice.core

/**
 * What the Orchestrator's picker names. The server says what its next session starts on (`choice`); a
 * server that doesn't send it leaves the office default unnamed, rather than guessing its model.
 */
object OrchestratorPick {
    /**
     * The model the picker shows: the owner's pick; else the model the office resolved, with Droid's own
     * default when it names none; else null, meaning unknown (no server choice).
     */
    fun model(pick: String?, choice: OrchestratorChoice?, droidDefault: String?): String? {
        if (pick != null) return pick
        if (choice == null) return null
        return choice.model ?: droidDefault
    }

    /** The effort the owner picked, else the one the office resolved for the next session. */
    fun effort(pick: String?, choice: OrchestratorChoice?): String? = pick ?: choice?.effort
}
