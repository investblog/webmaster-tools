// Types for site/diagrams.mjs, for test/site-diagrams.test.ts.
export interface MermaidBlock {
  caption: string;
  source: string;
}
export const DIAGRAMS: string;
export const DIAGRAMS_CSS: string;
export function hashOf(source: string): string;
export function mermaidBlocks(md: string): MermaidBlock[];
export function contentBlocks(): (MermaidBlock & { file: string })[];
export function diagramsCss(hashes: readonly string[]): string;
export function themeable(raw: string, id: string): { svg: string; css: string };
export function fixedColours(text: string): string[];
