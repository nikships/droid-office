// Factory-styled Whiteboard artifact builders for GitHub-Flavored Markdown, Video, and Image cards,
// plus relative asset discovery and video timecode parsing. Pure ES2022 so server and client share
// identical rendering and sanitization without extra runtime dependencies.

export type { ArtifactAction, ImageArtifactOptions, MarkdownArtifactOptions, TimecodePart, VideoArtifactOptions } from './whiteboard/artifact-shared.js';
export { renderImageArtifact } from './whiteboard/image-artifact.js';
export { renderMarkdownArtifact } from './whiteboard/markdown-artifact.js';
export { extractMarkdownTitle, markdownReferences } from './whiteboard/markdown-parser.js';
export { formatMediaTimestamp, parseTimecodeTokens, renderVideoArtifact } from './whiteboard/video-artifact.js';
