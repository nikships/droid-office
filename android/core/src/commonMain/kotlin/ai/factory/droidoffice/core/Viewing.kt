package ai.factory.droidoffice.core
/** The worker whose page is on screen. While one page gives way to another, only the newer one may say so. */
class Viewing {
    private var page: Any? = null
    var workerId: String? = null
        private set
    fun show(page: Any, workerId: String) { this.page = page; this.workerId = workerId }
    fun leave(page: Any) { if (this.page === page) { this.page = null; workerId = null } }
}
