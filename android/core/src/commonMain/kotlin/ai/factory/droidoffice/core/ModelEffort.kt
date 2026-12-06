package ai.factory.droidoffice.core

/**
 * The reasoning effort a worker or the Orchestrator runs on, as the pickers show it. The slider has
 * no Default stop: it shows the stop the model actually runs on. Wire values are droid's effort ids.
 */
object ModelEffort {
    /**
     * The stop the slider shows: the owner's pick when the model takes it, else the model's own default
     * when it takes that, else null (the model takes no effort the office can pin).
     */
    fun shown(picked: String?, supported: List<String>, ownDefault: String?): String? =
        picked?.takeIf { it in supported } ?: ownDefault?.takeIf { it in supported }

    /**
     * A model's own default. Droid's settings default belongs to the one model Droid runs by default,
     * so it applies to that model alone.
     */
    fun defaultOf(model: String?, own: String?, droidModel: String?, droidDefault: String?): String? =
        own ?: droidDefault?.takeIf { model != null && model == droidModel }
}
