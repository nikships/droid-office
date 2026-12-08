package ai.factory.droidoffice.ui.theme.artwork

import ai.factory.droidoffice.R
import androidx.compose.ui.graphics.Color

internal val NeoTokyo = Artwork(
    id = "neo-tokyo", name = "Neo Tokyo", blurb = "Rain on the glass, neon on the river.",
    image = R.drawable.art_neo_tokyo, preview = R.drawable.preview_neo_tokyo,
    portrait = PortraitArt(R.drawable.art_neo_tokyo_portrait, focalX = .73f, focalY = .34f),
    x = .60f, y = .50f,
    bg = Color(0xFF06060D), tint = Color(0xFF090914), text = Color(0xFFF4F1FF), muted = Color(0xFFAAA5C2),
    accent = Color(0xFFFF3F8E), accent2 = Color(0xFF2FE0FF), line = Color(0xFFE2DCFF), glass = .72f,
    terminal = TerminalInk("#f4f1ff", "#ff3f8e", "#05050c", "#4a1a33"),
    luminous = LuminousComposerPalette(
        surface = Color(0xFF05050C), core = Color(0xFFFF599D), mid = Color(0xFFFA66D2), hi = Color(0xFFEC9BFF),
        mix = Color(0xFF9290FF), accent2 = Color(0xFF2FE0FF), incandescent = Color(0xFFF4E8FF),
        stop = Color(0xFFFF4252), stopHi = Color(0xFFFF6EA8),
        rimStops = listOf(Color(0x8FD62676), Color(0xDBFF599D), Color(0xD1FA66D2), Color(0xCCEC9BFF), Color(0xD69290FF), Color(0xDB2FE0FF), Color(0x6674E8FF)),
        bloomStops = listOf(Color(0x85D62676), Color(0xFFFF599D), Color(0xFFFA66D2), Color(0xFF9290FF), Color(0xFF2FE0FF), Color(0x5C2FE0FF)),
    ),
)
