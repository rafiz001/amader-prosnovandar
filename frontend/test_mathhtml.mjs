import { JSDOM } from '/home/rafiz/projects/chatFIZ/chatfiz/node_modules/jsdom/lib/api.js';
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost' });
global.window = dom.window;
global.document = dom.window.document;
global.innerHeight = 800;
global.innerWidth = 1200;
global.requestAnimationFrame = (cb) => setTimeout(cb, 0);

const { Editor } = await import('@tiptap/core');
const StarterKit = (await import('@tiptap/starter-kit')).default;
const { Markdown } = await import('@tiptap/markdown');
const { Mathematics } = await import('@tiptap/extension-mathematics');

const md = `This is $x^2$ and block:\n\n$$\ny=x\n$$`;
const editor = new Editor({ extensions: [StarterKit, Markdown, Mathematics], content: md, contentType: 'markdown' });
console.log('HTML:\n' + editor.getHTML());
console.log('MARKDOWN:\n' + editor.getMarkdown());
