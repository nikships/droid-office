package ai.factory.droidoffice.ui.theme.artwork

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Shimmer and spin in the Thread follow the same gate as artwork motion. */
class ArtworkMotionTest {
    @Test
    fun aZeroAnimatorScaleDisablesShimmerAndSpin() {
        assertFalse(artworkAnimates(0f, 1f))
        assertFalse(artworkAnimates(1f, 0f))
        assertTrue(artworkAnimates(1f, 1f))
    }
}
