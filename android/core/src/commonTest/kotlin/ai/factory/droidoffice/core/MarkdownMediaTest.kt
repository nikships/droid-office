package ai.factory.droidoffice.core
import ai.factory.droidoffice.core.Markdown.Block
import kotlin.test.Test
import kotlin.test.assertEquals
class MarkdownMediaTest {
    @Test
    fun localMediaMatchesTheWebThread() {
        assertEquals(Markdown.LocalMedia("/Users/nik/a b/promo.MP4", Markdown.MediaKind.Video), Markdown.localMedia("/Users/nik/a%20b/promo.MP4"))
        assertEquals(listOf(Markdown.MediaKind.Image, Markdown.MediaKind.Video, Markdown.MediaKind.Video), listOf("~/a.png", "docs/a.webm", "file:///tmp/a.mov").map { Markdown.localMedia(it)?.kind })
        for (other in listOf("https://example.com/a.mp4", "docs/a.md", "mp4", "")) assertEquals(null, Markdown.localMedia(other), other)
    }
    @Test
    fun videoTagsAreVideoBlocks() {
        val dir = "/Users/nik/office-info/.droid-office/orchestrator/readshade-promo-code"
        val blocks = Markdown.parse("Here it is:\n<video src=\"$dir/promo.mp4\" label=\"Redeeming 100 extra articles on Android\"></video>\n\n![Chrome shows 99 extra articles left]($dir/08-chrome.png)", paths = true, math = true)
        assertEquals(listOf(Block.Video("Redeeming 100 extra articles on Android", "$dir/promo.mp4"), Block.Image("Chrome shows 99 extra articles left", "$dir/08-chrome.png")), blocks.drop(1))
        assertEquals(listOf(Block.Video("a.mp4", "docs/a.mp4")), Markdown.parse("<video\n  controls\n  width=600\n>\n  <source src='docs/a.mp4' type=\"video/mp4\">\n  Not supported.\n</video>"))
        assertEquals(Block.Video("A > B & C", "a.mp4"), Markdown.parse("<VIDEO SRC=a.mp4 title=\"A > B &amp; C\" />").single())
        val more = Markdown.parse("<video src=\"a.mp4\"></video> after\nnext line")
        assertEquals("after next line", (more[1] as Block.Paragraph).spans.joinToString("") { it.text }.trim())
        assertEquals("after", (Markdown.parse("<video src=\"a.mp4\">\nafter")[1] as Block.Paragraph).spans.single().text)
        for (first in listOf("<video src=\"a.mp4\" />", "<video src=\"a.mp4\">")) {
            val two = Markdown.parse("$first\n\nbetween\n\n<video src=\"b.mp4\"></video>")
            assertEquals(listOf("a.mp4", "between", "b.mp4"), two.map { if (it is Block.Video) it.src else (it as Block.Paragraph).spans.single().text }, first)
        }
        for (text in listOf("<video src=\"a.mp4", "<video></video>", "<videos src=\"a.mp4\">", "`<video src=\"a.mp4\">`")) assertEquals(null, Markdown.parse(text).firstOrNull { it is Block.Video }, text)
        assertEquals("<video src=\"a.mp4\"></video>", (Markdown.parse("```\n<video src=\"a.mp4\"></video>\n```").single() as Block.Code).text)
    }
    @Test
    fun linksToLocalFilesOpenInTheApp() {
        fun span(source: String) = (Markdown.parse(source, paths = true).single() as Block.Paragraph).spans.first { it.text != "See " }
        assertEquals(WorkspacePaths.Ref("/tmp/.droid-office/orchestrator/promo.mp4"), span("See [walkthrough](/tmp/.droid-office/orchestrator/promo.mp4)").file)
        assertEquals(WorkspacePaths.Ref("src/app.ts", 12), span("See [the app](src/app.ts:12)").file)
        assertEquals("https://x.dev/a.mp4", span("See [walkthrough](https://x.dev/a.mp4)").link)
        val nested = Markdown.parse("- [a](/tmp/a.mp4)\n> [!NOTE]\n> [b](/tmp/b.mp4)\n\n| f |\n|---|\n| [c](/tmp/c.mp4) |", paths = true)
        assertEquals("/tmp/a.mp4", (nested[0] as Block.Item).spans.single().file?.path)
        assertEquals("/tmp/b.mp4", (nested[1] as Block.Alert).paragraphs[0].single().file?.path)
        assertEquals("/tmp/c.mp4", (nested[2] as Block.Table).rows[0][0].single().file?.path)
        assertEquals("See [walkthrough](/tmp/promo.mp4)", (Markdown.parse("See [walkthrough](/tmp/promo.mp4)").single() as Block.Paragraph).spans.joinToString("") { it.text }, "a link nothing here can open keeps its path")
        for (other in listOf("mailto:a@b.co", "#top", "docs/")) assertEquals(null, span("See [it]($other)").file, other)
    }
}
