package ai.factory.droidoffice.artwork

import ai.factory.droidoffice.R
import ai.factory.droidoffice.ui.theme.artwork.Artworks
import ai.factory.droidoffice.ui.theme.artwork.PortraitArt
import org.junit.Assert.assertEquals
import org.junit.Test

class EngineeringTest {
    @Test fun eachPhoneThemeUsesItsOwnCenteredPortrait() {
        val portraits = mapOf(
            "launch-control" to R.drawable.art_launch_control_portrait,
            "local-inference" to R.drawable.art_local_inference_portrait,
            "droid-foundry" to R.drawable.art_droid_foundry_portrait,
            "monocoque" to R.drawable.art_monocoque_portrait,
            "first-silicon" to R.drawable.art_first_silicon_portrait,
        )
        for ((id, image) in portraits) {
            val theme = requireNotNull(Artworks.find(id))
            assertEquals(id, PortraitArt(image, .5f, .5f), theme.phoneArt(true, 448))
        }
    }
}
