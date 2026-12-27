package ai.factory.droidoffice.core
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * What a stopped turn never read, offered by the office for one worker at a time. An offer waits here until that worker's
 * own draft holds it, and only then is the office told, so nothing is lost while the draft is out of sight.
 */
class ThreadReturns(private val send: (String) -> Boolean) {
    data class Message(val id: String, val text: String, val images: List<String> = emptyList())
    /** [arrival] tells one offer from the next, also when both carry the same messages. */
    data class Offer(val arrival: Int, val messages: List<Message>)
    data class State(val offers: Map<String, Offer> = emptyMap(), val watched: Set<String> = emptySet(), val placed: Set<String> = emptySet(), val arrivals: Int = 0)
    private val mutable = MutableStateFlow(State())
    val state: StateFlow<State> = mutable.asStateFlow()

    /** The office offers messages only to whoever watches the worker's Thread, and to someone else once that ends. */
    fun watch(workerId: String, on: Boolean) = mutable.update { if (on) it.copy(watched = it.watched + workerId) else it.copy(watched = it.watched - workerId, offers = it.offers - workerId) }
    /** The connection or the floor went, and every offer with it. */
    fun withdraw() = mutable.update { it.copy(offers = emptyMap()) }
    fun offer(workerId: String, messages: List<Message>) {
        var known = emptyList<Message>()
        mutable.update { s ->
            val (held, fresh) = messages.partition { it.id in s.placed }
            known = held
            when {
                workerId !in s.watched -> s
                fresh.isEmpty() -> s.copy(offers = s.offers - workerId)
                else -> s.copy(offers = s.offers + (workerId to Offer(s.arrivals + 1, fresh)), arrivals = s.arrivals + 1)
            }
        }
        // The office never heard that these are in the draft already.
        if (known.isNotEmpty()) send(ClientMsg.returnedTaken(workerId, known.map { it.id }))
    }
    /** Hands [into] the messages whose pictures fit in [room], in order, then tells the office. The others keep waiting. */
    fun place(workerId: String, room: Int, into: (List<Message>) -> Unit) {
        var taken = emptyList<Message>()
        mutable.update { s ->
            taken = emptyList()
            val offer = s.offers[workerId] ?: return@update s
            var left = room.coerceAtLeast(0)
            taken = offer.messages.filter { m -> (m.images.size <= left).also { fits -> if (fits) left -= m.images.size } }
            if (taken.isEmpty()) return@update s
            val rest = offer.messages - taken.toSet()
            s.copy(offers = if (rest.isEmpty()) s.offers - workerId else s.offers + (workerId to offer.copy(messages = rest)), placed = s.placed + taken.map { it.id })
        }
        if (taken.isEmpty()) return
        into(taken)
        send(ClientMsg.returnedTaken(workerId, taken.map { it.id }))
    }
}
