import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

// MCP page IDs are local to a process. Pass Chrome's stable target ID between the two servers instead.
const handler = new URL('./node_modules/chrome-devtools-mcp/build/src/ToolHandler.js', import.meta.url);
let source = readFileSync(handler, 'utf8');
function replace(from, to) {
  assert.equal(source.split(from).length, 2, `Unexpected Chrome MCP ToolHandler: ${from}`);
  source = source.replace(from, to);
}

replace("import { McpResponse }", `import { renameSync, writeFileSync } from 'node:fs';
import { McpResponse }`);
replace('export class ToolHandler {', `const preview = process.env.CLOUD_DSH_BROWSER_PREVIEW === '1';
function rememberPage(page) {
    if (preview) return;
    const target = page.pptrPage.target()._targetId;
    if (typeof target !== 'string' || !/^[A-Fa-f0-9]{32}$/.test(target)) return;
    const path = '/tmp/cloud-dsh-browser-target';
    try {
        writeFileSync(path + '.next', target, { mode: 0o600 });
        renameSync(path + '.next', path);
    } catch (error) {
        logger?.('Could not record browser preview target', error);
    }
}
export class ToolHandler {`);
replace('        this.registeredInputSchema =', `        if (preview && tool.name === 'take_screenshot') {
            this.inputSchema = { ...tool.schema, previewTarget: zod.string().regex(/^[A-Fa-f0-9]{32}$/) };
        }
        this.registeredInputSchema =`);
replace(`                    page =
                        this.serverArgs.pageIdRouting &&
                            pageId !== undefined &&
                            !this.serverArgs.slim
                            ? context.getPageById(pageId)
                            : context.getSelectedMcpPage();`, `                    if (preview && this.tool.name === 'take_screenshot') {
                        await context.createPagesSnapshot();
                        page = context.getPages().find(candidate => candidate.pptrPage.target()._targetId === params.previewTarget);
                        if (!page) throw new Error('Preview tab is no longer open');
                    } else {
                        page = this.serverArgs.pageIdRouting && pageId !== undefined && !this.serverArgs.slim
                            ? context.getPageById(pageId)
                         : context.getSelectedMcpPage();
                        rememberPage(page);
                    }`);
replace(`                    }, response, context);
                }
            }
            catch`, `                    }, response, context);
                    if (!preview && ['new_page', 'select_page'].includes(this.tool.name)) {
                        rememberPage(context.getSelectedMcpPage());
                    }
                }
            }
            catch`);

writeFileSync(handler, source);

const mcpPage = new URL('./node_modules/chrome-devtools-mcp/build/src/McpPage.js', import.meta.url);
source = readFileSync(mcpPage, 'utf8');
replace('    async #initFocusEmulationNoThrow() {', `    async #initFocusEmulationNoThrow() {
        if (process.env.CLOUD_DSH_BROWSER_PREVIEW === '1') return;`);
writeFileSync(mcpPage, source);
