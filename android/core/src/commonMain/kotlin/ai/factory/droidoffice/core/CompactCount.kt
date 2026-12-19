package ai.factory.droidoffice.core
import kotlin.math.*
/** A count as short text: `850`, `1.5k`, `20k`, `200k`, `1.2M`, `2.5B`. One decimal below 100 of a unit, whole units above (`compactCount` in `src/shared/compact-count.ts`). */
fun compactCount(n: Long): String = compactCount(n.toDouble())
fun compactCount(n: Double): String {
    val a = abs(n)
    fun cut(v: Double, unit: String) = (if (abs(v) >= 99.95) jsRound(v).toString() else oneDecimal(v)) + unit
    return when {
        a >= 999_500_000 -> cut(n / 1e9, "B")
        a >= 999_500 -> cut(n / 1e6, "M")
        a >= 999.5 -> cut(n / 1e3, "k")
        else -> jsRound(n).toString()
    }
}
/** JavaScript's `Math.round`: a half rounds up. */
internal fun jsRound(v: Double): Long = floor(v + 0.5).toLong()
/** `Number(v.toFixed(1))` as text: the tenth nearest the double's exact value, the larger on an exact tie, and no decimal on a whole number. */
private fun oneDecimal(v: Double): String {
    val a = abs(v)
    var tenths = floor(a * 10).toLong()
    if (!belowHalf(a, 2 * tenths + 1)) tenths++
    val sign = if (v < 0 && tenths > 0) "-" else ""
    return sign + (tenths / 10) + (if (tenths % 10 != 0L) ".${tenths % 10}" else "")
}
/** Whether `a` lies below `k / 20` exactly, comparing the double's own binary value rather than a rounded `a * 20`: `1150 / 1e3` is a hair under 1.15 and reads `1.1k`, while `1250 / 1e3` is exactly 1.25 and reads `1.3k`. */
private fun belowHalf(a: Double, k: Long): Boolean {
    val bits = a.toRawBits()
    val biased = ((bits ushr 52) and 0x7FF).toInt()
    val fraction = bits and 0xFFFFFFFFFFFFFL
    val mantissa = if (biased == 0) fraction else fraction or (1L shl 52)
    // a = mantissa · 2^exponent, so a · 20 < k compares two integers. The counts passed here (from 0.9995 to 1000) keep both under 2^60.
    val exponent = (if (biased == 0) 1 else biased) - 1075
    return when {
        exponent >= 0 -> false
        -exponent >= 62 -> true
        else -> mantissa * 20 < (k shl -exponent)
    }
}
