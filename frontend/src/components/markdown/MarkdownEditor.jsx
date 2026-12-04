import { useCallback, useEffect, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import { generateHTML } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown as TiptapMarkdown } from '@tiptap/markdown';
import { Mathematics } from '@tiptap/extension-mathematics';
import {
  Table,
  TableRow,
  TableCell,
  TableHeader,
} from '@tiptap/extension-table';
import { Link } from '@tiptap/extension-link';
import { TextAlign } from '@tiptap/extension-text-align';
import { TextStyle, FontSize } from '@tiptap/extension-text-style';
import { FontFamily } from '@tiptap/extension-font-family';
import { Placeholder } from '@tiptap/extension-placeholder';
import { Underline } from '@tiptap/extension-underline';
import { cn } from '../../lib/utils.js';
import { Button } from '../ui/index.js';
import { Markdown as MarkdownRenderer } from './Markdown.jsx';
import { MathEditor } from './MathEditor.jsx';

const TOOLBAR = [
  { key: 'bold', label: 'B', title: 'গাঢ়', className: 'font-bold', active: (e) => e.isActive('bold') },
  { key: 'italic', label: 'I', title: 'বাঁকা', className: 'italic font-serif', active: (e) => e.isActive('italic') },
  { key: 'underline', label: 'U', title: 'নিম্নরেখা', className: 'underline', active: (e) => e.isActive('underline') },
  { key: 'heading', label: 'H2', title: 'শিরোনাম', className: 'font-semibold', active: (e) => e.isActive('heading', { level: 2 }) },
  { key: 'quote', label: '❝', title: 'উদ্ধৃতি', active: (e) => e.isActive('blockquote') },
  { key: 'code', label: '</>', title: 'কোড ব্লক', className: 'font-mono text-[10px]', active: (e) => e.isActive('codeBlock') },
  { key: 'link', label: '🔗', title: 'সংযোগ', active: (e) => e.isActive('link') },
  { key: 'bullet', label: '•', title: 'বুলেট তালিকা', active: (e) => e.isActive('bulletList') },
  { key: 'number', label: '1.', title: 'ক্রমিক তালিকা', active: (e) => e.isActive('orderedList') },
];

const clampSize = (value, min, max) => Math.min(max, Math.max(min, Number(value) || min));

function buildTableMarkdown(rows, cols) {
  const header = Array.from({ length: cols }, (_, i) => `কলাম ${i + 1}`);
  const divider = Array.from({ length: cols }, () => '---');
  const body = Array.from({ length: Math.max(0, rows - 1) }, () =>
    Array.from({ length: cols }, () => '  ')
  );
  return [header, divider, ...body]
    .map((cells) => `| ${cells.join(' | ')} |`)
    .join('\n');
}

function ToolbarButton({ title, className, onClick, active, children }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={!!active}
      onClick={onClick}
      className={cn(
        'grid h-8 min-w-[2rem] place-items-center rounded-md px-2 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300',
        active
          ? 'bg-indigo-100 text-indigo-700 shadow-sm'
          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
        className
      )}
    >
      {children}
    </button>
  );
}

export function MarkdownEditor({
  value,
  onChange,
  rows = 4,
  placeholder,
  dir,
  align,
  className,
}) {
  const editorRef = useRef(null);
  const [mathOpen, setMathOpen] = useState(false);
  const [mathDraft, setMathDraft] = useState('');
  const [mathDisplay, setMathDisplay] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [colWidth, setColWidth] = useState('');
  const [rowHeight, setRowHeight] = useState('');
  const [fontSizePt, setFontSizePt] = useState(12);

  const textAlign = align || undefined;

  const CustomTableCell = TableCell.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        height: {
          default: null,
          parseHTML: (element) =>
            element.style?.height || element.getAttribute('data-height') || null,
          renderHTML: (attributes) => {
            if (!attributes.height) return {};
            return {
              style: `height:${attributes.height}`,
              'data-height': attributes.height,
            };
          },
        },
      };
    },
  });

  const CustomTableHeader = TableHeader.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        height: {
          default: null,
          parseHTML: (element) =>
            element.style?.height || element.getAttribute('data-height') || null,
          renderHTML: (attributes) => {
            if (!attributes.height) return {};
            return {
              style: `height:${attributes.height}`,
              'data-height': attributes.height,
            };
          },
        },
        transparent: {
          default: false,
          parseHTML: (element) => element.getAttribute('data-transparent') === 'true',
          renderHTML: (attributes) => {
            if (!attributes.transparent) return {};
            return {
              'data-transparent': 'true',
              style: 'background-color: transparent;',
            };
          },
        },
      };
    },
  });

  let tiptapExtensions;
  const CustomTable = Table.extend({});

  tiptapExtensions = [
    StarterKit.configure({ link: false, underline: false }),
    TiptapMarkdown,
    Mathematics.configure({
      katexOptions: { throwOnError: false, strict: false, trust: false },
      inlineOptions: {
        onClick: (node, pos) => {
          const ed = editorRef.current;
          if (!ed) return;
          const next = window.prompt('গণিত (LaTeX):', node.attrs.latex || '');
          if (next !== null) {
            ed.commands.updateInlineMath({ latex: next, pos });
          }
        },
      },
      blockOptions: {
        onClick: (node, pos) => {
          const ed = editorRef.current;
          if (!ed) return;
          const next = window.prompt('গণিত (LaTeX):', node.attrs.latex || '');
          if (next !== null) {
            ed.commands.updateBlockMath({ latex: next, pos });
          }
        },
      },
    }),
    CustomTable.configure({ resizable: true }),
    TableRow,
    CustomTableCell,
    CustomTableHeader,
    Link.configure({ openOnClick: false, autolink: true }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    TextStyle,
    FontSize,
    FontFamily,
    Underline,
    Placeholder.configure({ placeholder: placeholder || 'লিখুন…' }),
  ];

  const editor = useEditor({
    extensions: tiptapExtensions,
    content: value || '',
    contentType: /<[a-z][\\s\\S]*>/i.test(value || '') ? 'html' : 'markdown',
    onUpdate: ({ editor: ed }) => {
      onChange?.(ed.getHTML());
    },
    onCreate: ({ editor: ed }) => {
      editorRef.current = ed;
    },
    editorProps: {
      attributes: {
        class: cn('md-content focus:outline-none px-3 py-2', className),
        dir: dir || undefined,
        style: textAlign ? `text-align:${textAlign}` : undefined,
      },
    },
  });

  // Keep editor in sync with externally changed value.
  useEffect(() => {
    if (!editor) return;
    if (editor.isFocused) return;
    const current = editor.getHTML();
    if ((value || '') !== current) {
      const isHtml = /<[a-z][\\s\\S]*>/i.test(value || '');
      editor.commands.setContent(value || '', {
        contentType: isHtml ? 'html' : 'markdown',
      });
    }
  }, [value, editor]);

  // Update direction / alignment attributes.
  useEffect(() => {
    if (!editor) return;
    editor.setOptions({
      editorProps: {
        attributes: {
          class: cn('md-content focus:outline-none px-3 py-2', className),
          dir: dir || undefined,
          style: textAlign ? `text-align:${textAlign}` : undefined,
        },
      },
    });
  }, [dir, align, className, editor]);

  const closeMath = useCallback(() => {
    setMathOpen(false);
    setMathDraft('');
  }, []);

  const insertMath = useCallback(() => {
    const tex = mathDraft.trim();
    if (!tex || !editor) return;
    if (mathDisplay) {
      editor.chain().focus().insertBlockMath({ latex: tex }).run();
    } else {
      editor.chain().focus().insertInlineMath({ latex: tex }).run();
    }
    closeMath();
  }, [editor, mathDraft, mathDisplay, closeMath]);

  const closeTable = useCallback(() => {
    setTableOpen(false);
  }, []);

  const insertTable = useCallback(() => {
    if (!editor) return;
    const rowsN = clampSize(tableRows, 2, 20);
    const colsN = clampSize(tableCols, 2, 10);
    editor.chain().focus().insertTable({ rows: rowsN, cols: colsN, withHeaderRow: true }).run();
    closeTable();
  }, [editor, tableRows, tableCols, closeTable]);

  const applyColWidth = useCallback(() => {
    if (!editor) return;
    const w = Number(colWidth);
    if (!Number.isFinite(w) || w <= 0) return;
    const px = Math.round(w * (4 / 3));
    const tr = editor.state.tr;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') {
        tr.setNodeMarkup(pos, null, { ...node.attrs, colwidth: [px] });
      }
    });
    editor.view.dispatch(tr);
  }, [editor, colWidth]);

  const applyRowHeight = useCallback(() => {
    if (!editor) return;
    const raw = String(rowHeight).trim();
    if (!raw) return;
    const value = /pt$/i.test(raw) ? raw : `${raw}pt`;
    const tr = editor.state.tr;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') {
        tr.setNodeMarkup(pos, null, { ...node.attrs, height: value });
      }
    });
    editor.view.dispatch(tr);
  }, [editor, rowHeight]);

  const toggleHeaderTransparent = useCallback(() => {
    if (!editor) return;
    let allTransparent = true;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'tableHeader' && !node.attrs.transparent) {
        allTransparent = false;
      }
    });
    const tr = editor.state.tr;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'tableHeader') {
        tr.setNodeMarkup(pos, null, { ...node.attrs, transparent: !allTransparent });
      }
    });
    editor.view.dispatch(tr);
  }, [editor]);

  const tablePreview = buildTableMarkdown(
    clampSize(tableRows, 2, 20),
    clampSize(tableCols, 2, 10)
  );

  const run = useCallback(
    (key) => {
      if (!editor) return;
      switch (key) {
        case 'bold':
          editor.chain().focus().toggleBold().run();
          break;
        case 'italic':
          editor.chain().focus().toggleItalic().run();
          break;
        case 'underline':
          editor.chain().focus().toggleUnderline().run();
          break;
        case 'heading':
          editor.chain().focus().toggleHeading({ level: 2 }).run();
          break;
        case 'quote':
          editor.chain().focus().toggleBlockquote().run();
          break;
        case 'code':
          editor.chain().focus().toggleCodeBlock().run();
          break;
        case 'link': {
          const prev = editor.getAttributes('link').href;
          const url = window.prompt('URL', prev || 'https://');
          if (url === null) return;
          if (url === '') editor.chain().focus().unsetLink().run();
          else editor.chain().focus().setLink({ href: url }).run();
          break;
        }
        case 'bullet':
          editor.chain().focus().toggleBulletList().run();
          break;
        case 'number':
          editor.chain().focus().toggleOrderedList().run();
          break;
        default:
          return;
      }
    },
    [editor]
  );

  const applyFontSize = useCallback(() => {
    if (!editor) return;
    const pt = clampSize(fontSizePt, 4, 48);
    editor.chain().focus().setFontSize(`${pt}pt`).run();
  }, [editor, fontSizePt]);

  const openMath = useCallback((display) => {
    setMathDisplay(display);
    setMathOpen(true);
    setTableOpen(false);
  }, []);

  const openTable = useCallback(() => {
    setTableOpen(true);
    setMathOpen(false);
  }, []);

  return (
    <div
      className={cn(
        'overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100',
      )}
    >
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50/80 px-2 py-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {TOOLBAR.map((item) => (
            <ToolbarButton
              key={item.key}
              title={item.title}
              className={item.className}
              active={editor ? item.active?.(editor) : false}
              onClick={() => run(item.key)}
            >
              {item.label}
            </ToolbarButton>
          ))}
          <span className="mx-1 h-5 w-px bg-slate-200" />
          <ToolbarButton title="সারণি ঢোকান" active={tableOpen} onClick={openTable}>
            ▦
          </ToolbarButton>
          <ToolbarButton title="এক লাইনের গণিত ঢোকান" active={mathOpen && !mathDisplay} onClick={() => openMath(false)}>
            ∑
          </ToolbarButton>
          <ToolbarButton title="আলাদা লাইনের গণিত ঢোকান" active={mathOpen && mathDisplay} onClick={() => openMath(true)}>
            ∑<span className="ml-0.5 text-[9px] opacity-60">▭</span>
          </ToolbarButton>
          <span className="mx-1 h-5 w-px bg-slate-200" />
          <div className="flex items-center gap-0.5 rounded-md border border-slate-200 bg-white px-1 py-0.5">
            <ToolbarButton
              title="ফন্ট ছোট করুন"
              onClick={() => {
                const next = clampSize(Number(fontSizePt) - 0.5, 4, 48);
                setFontSizePt(next);
                editor?.chain().focus().setFontSize(`${next}pt`).run();
              }}
              className="h-6 min-w-[1.5rem] px-1 text-xs"
            >
              −
            </ToolbarButton>
            <input
              type="number"
              min="4"
              max="48"
              step="0.5"
              value={fontSizePt}
              onChange={(e) => setFontSizePt(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyFontSize(); } }}
              title="ফন্ট আকার (পয়েন্ট)"
              aria-label="ফন্ট আকার (পয়েন্ট)"
              className="h-6 w-12 bg-transparent text-center text-xs text-slate-700 focus:outline-none"
            />
            <ToolbarButton
              title="ফন্ট বড় করুন"
              onClick={() => {
                const next = clampSize(Number(fontSizePt) + 0.5, 4, 48);
                setFontSizePt(next);
                editor?.chain().focus().setFontSize(`${next}pt`).run();
              }}
              className="h-6 min-w-[1.5rem] px-1 text-xs"
            >
              +
            </ToolbarButton>
            <ToolbarButton
              title="নির্বাচিত অংশে আকার প্রয়োগ করুন"
              onClick={applyFontSize}
              className="h-6 min-w-[1.75rem] px-1.5 text-xs"
            >
              pt
            </ToolbarButton>
          </div>
        </div>
      </div>

      {tableOpen && (
        <div className="border-b border-slate-200 bg-slate-50/70 p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              সারণি সম্পাদক
            </p>
            <button
              type="button"
              onClick={closeTable}
              className="text-xs font-medium text-indigo-600 hover:underline"
            >
              বন্ধ করুন
            </button>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs font-medium text-slate-600">
              সারি (শিরোনামসহ)
              <input
                type="number"
                min="2"
                max="20"
                value={tableRows}
                onChange={(e) => setTableRows(e.target.value)}
                className="ml-1.5 w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 shadow-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              কলাম
              <input
                type="number"
                min="2"
                max="10"
                value={tableCols}
                onChange={(e) => setTableCols(e.target.value)}
                className="ml-1.5 w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 shadow-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </label>
            <div className="ml-auto flex items-center gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={closeTable}>
                বাতিল
              </Button>
              <Button type="button" size="sm" icon="check" onClick={insertTable}>
                ঢোকান
              </Button>
            </div>
          </div>

          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="text-xs font-medium text-slate-600">
              কলামের প্রস্থ (pt)
              <div className="mt-1 flex gap-2">
                <input
                  type="number"
                  min="20"
                  value={colWidth}
                  onChange={(e) => setColWidth(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 shadow-sm focus:border-indigo-400 focus:outline-none"
                />
                <Button type="button" size="sm" variant="secondary" onClick={applyColWidth}>
                  প্রয়োগ
                </Button>
              </div>
            </label>
            <label className="text-xs font-medium text-slate-600">
              সারির উচ্চতা (pt)
              <div className="mt-1 flex gap-2">
                <input
                  type="number"
                  min="10"
                  value={rowHeight}
                  onChange={(e) => setRowHeight(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 shadow-sm focus:border-indigo-400 focus:outline-none"
                />
                <Button type="button" size="sm" variant="secondary" onClick={applyRowHeight}>
                  প্রয়োগ
                </Button>
              </div>
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-600">সারি/কলাম:</span>
            <Button type="button" size="sm" variant="secondary" onClick={() => editor?.chain().focus().addRowBefore().run()}>+ সারি আগে</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => editor?.chain().focus().addRowAfter().run()}>+ সারি পরে</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => editor?.chain().focus().addColumnBefore().run()}>+ কলাম আগে</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => editor?.chain().focus().addColumnAfter().run()}>+ কলাম পরে</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => editor?.chain().focus().deleteRow().run()}>সারি মুছুন</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => editor?.chain().focus().deleteColumn().run()}>কলাম মুছুন</Button>
            <Button type="button" size="sm" variant="danger" onClick={() => editor?.chain().focus().deleteTable().run()}>সারণি মুছুন</Button>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={toggleHeaderTransparent}>
              হেডার স্বচ্ছ/রঙিন করুন
            </Button>
            <span className="text-[11px] text-slate-400">সারণির হেডার সারির ব্যাকগ্রাউন্ড টগল করুন</span>
          </div>

          <div className="mt-2 max-h-40 overflow-auto rounded-lg border border-slate-200 bg-white p-2">
            <MarkdownRenderer className="text-xs text-slate-700">{tablePreview}</MarkdownRenderer>
          </div>
        </div>
      )}

      {mathOpen && (
        <div className="border-b border-indigo-100 bg-indigo-50/50 p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
              গণিত সম্পাদক · {mathDisplay ? 'আলাদা লাইন' : 'এক লাইন'}
            </p>
            <button
              type="button"
              onClick={closeMath}
              className="text-xs font-medium text-indigo-600 hover:underline"
            >
              বন্ধ করুন
            </button>
          </div>
          <MathEditor
            value={mathDraft}
            onChange={setMathDraft}
            rows={2}
            display={mathDisplay}
            autoFocus
            placeholder="যেমন: x^2 + y^2 = r^2"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={mathDisplay}
                onChange={(e) => setMathDisplay(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-indigo-600"
              />
              আলাদা লাইনে (ব্লক) সমীকরণ
            </label>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={closeMath}>
                বাতিল
              </Button>
              <Button
                type="button"
                size="sm"
                icon="check"
                onClick={insertMath}
                disabled={!mathDraft.trim()}
              >
                ঢোকান
              </Button>
            </div>
          </div>
        </div>
      )}

      <div
        dir={dir}
        className={cn('tiptap-shell', className)}
        style={{ minHeight: `${Math.max(4, rows) * 1.6}rem` }}
      >
        {editor ? <EditorContent editor={editor} /> : null}
      </div>

      <div className="border-t border-slate-100 bg-slate-50/60 px-3 py-1.5 text-[11px] text-slate-400">
        টিপ: গণিতের জন্য <code className="rounded bg-slate-100 px-1 text-slate-500">$...$</code> লিখুন · সারণি ও গণিত বাটন ব্যবহার করুন
      </div>
    </div>
  );
}