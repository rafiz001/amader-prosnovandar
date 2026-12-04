import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useToast } from '../../context/ToastContext.jsx';
import { API } from '../../lib/api.js';
import {
  DEFAULT_LAYOUT,
  PAGE_SIZES,
  QUESTION_ALIGN_OPTIONS,
  categoryHint,
  categoryKey,
  compareCategories,
  formatNumber,
  optionMarker,
  pageDimensions,
  paginateQuestions,
  paperFontSizes,
  paperTexts,
  questionMarker,
  watermarkSettings,
} from '../../lib/paperLayout.js';
import { bnNum, cn, dirOf } from '../../lib/utils.js';
import { Markdown } from '../markdown/Markdown.jsx';
import { MarkdownEditor } from '../markdown/MarkdownEditor.jsx';
import { MathTex } from '../markdown/MathTex.jsx';
import { Badge, Button } from '../ui/index.js';
import { Icon } from '../Icon.jsx';
import { AddQuestionsModal } from './AddQuestionsModal.jsx';

const MM_TO_PX = 96 / 25.4;
const COLUMN_GAP_MM = 8;
const COPY_GAP_MM = 10;
const PAGE_SLACK_PX = 2;
const MAX_IMAGE = 5 * 1024 * 1024;

const PER_QUESTION_ALIGNS = [
  { value: '', label: 'অটো' },
  ...QUESTION_ALIGN_OPTIONS,
];

function clampPt(value) {
  return Math.min(48, Math.max(4, Math.round((Number(value) || 4) * 10) / 10));
}

function questionPtOf(q) {
  const pt = Number(q?.font_pt);
  if (Number.isFinite(pt) && pt > 0) return pt;
  const legacy = Number(q?.font_scale);
  if (Number.isFinite(legacy) && legacy > 0 && Math.abs(legacy - 1) > 0.001) {
    return 13 * legacy * 0.75;
  }
  return 0;
}

const EDIT_INPUT =
  'w-full rounded-md border border-indigo-200 bg-white px-2 py-1 text-[13px] leading-relaxed text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100';
const EDIT_LABEL =
  'mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-indigo-500';

function EditField({ label, children, className }) {
  return (
    <div className={className}>
      <span className={EDIT_LABEL}>{label}</span>
      {children}
    </div>
  );
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

/**
 * Keeps derived paper data consistent after editing: question numbers, the answer
 * key and the totals all follow the questions.
 */
function withTotals(paper) {
  const questions = (paper.questions || []).map((q, index) => ({
    ...q,
    number: index + 1,
  }));
  const total_marks = questions.reduce((sum, q) => sum + (Number(q.marks) || 0), 0);
  const answer_key = questions
    .filter((q) => q.kind === 'mcq' || q.kind === 'true_false')
    .map((q) => ({
      number: q.number,
      type: q.type,
      kind: q.kind,
      ...(q.correct_option != null ? { correct_option: q.correct_option } : {}),
      answer: q.answer == null ? '' : String(q.answer),
    }));
  return {
    ...paper,
    questions,
    total_questions: questions.length,
    total_marks,
    answer_key,
  };
}

/**
 * Groups the paper's questions by question type. Categories follow the user's
 * saved order, falling back to multiple-choice, true/false, then written types.
 * Inside a category the original order is kept. Question numbers follow the
 * grouped order and may restart at 1 for each category.
 */
function groupQuestionsByCategory(
  questions,
  restartNumberingPerCategory = true,
  categoryOrder = []
) {
  const groups = new Map();
  questions.forEach((q, sourceIndex) => {
    const key = categoryKey(q);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        kind: q.kind || 'text',
        typeId: Number(q.type_id) || 0,
        type: q.type || '',
        items: [],
      });
    }
    groups.get(key).items.push({ q, sourceIndex });
  });

  const rank = new Map(
    (Array.isArray(categoryOrder) ? categoryOrder : []).map((key, index) => [
      key,
      index,
    ])
  );
  const ordered = [...groups.values()].sort((a, b) => {
    const ra = rank.has(a.key) ? rank.get(a.key) : Number.POSITIVE_INFINITY;
    const rb = rank.has(b.key) ? rank.get(b.key) : Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra - rb;
    return compareCategories(a, b);
  });

  const out = [];
  let number = 1;
  ordered.forEach((group) => {
    let groupNumber = 1;
    group.items.forEach((entry, index) => {
      out.push({
        q: {
          ...entry.q,
          number: restartNumberingPerCategory ? groupNumber : number,
        },
        sourceIndex: entry.sourceIndex,
        groupStart: index === 0,
      });
      number += 1;
      groupNumber += 1;
    });
  });
  return out;
}

function plainQuestionItems(questions) {
  return questions.map((q, sourceIndex) => ({
    q: { ...q, number: q.number ?? sourceIndex + 1 },
    sourceIndex,
    groupStart: false,
  }));
}

function buildAnswerKey(items) {
  const out = [];
  let groupIndex = 0;
  items.forEach((item) => {
    const { q } = item;
    if (item.groupStart) groupIndex += 1;
    if (q.kind !== 'mcq' && q.kind !== 'true_false') return;
    out.push({
      number: q.number,
      type: q.type,
      kind: q.kind,
      groupIndex,
      ...(q.correct_option != null ? { correct_option: q.correct_option } : {}),
      answer: q.answer == null ? '' : String(q.answer),
    });
  });
  return out;
}

function durationLabel(minutes, fmt, texts) {
  const total = Number(minutes);
  if (!Number.isFinite(total) || total <= 0) return '';
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  const parts = [];
  if (hours > 0) {
    parts.push(`${fmt(hours)} ${hours > 1 ? texts.hours : texts.hour}`);
  }
  if (mins > 0) {
    parts.push(`${fmt(mins)} ${mins > 1 ? texts.minutes : texts.minute}`);
  }
  return parts.join(' ');
}

function textOr(value, fallback = '') {
  if (value === undefined || value === null) return fallback;
  return String(value).trim();
}

function headerValues(paper, layout, fmt, texts) {
  const meta = paper.meta || {};
  const first = (paper.questions || [])[0] || {};
  const headings = layout.headings || {};
  const values = {
    institute: headings.institute ? textOr(paper.institute?.name) : '',
    class: headings.class
      ? textOr(meta.class_name, textOr(first.class_name))
      : '',
    subject: headings.subject
      ? textOr(meta.subject_name, textOr(first.subject_name))
      : '',
    introduction: headings.introduction ? textOr(meta.introduction) : '',
    time: headings.time
      ? textOr(meta.time, durationLabel(meta.duration_minutes, fmt, texts))
      : '',
    fullMarks: headings.fullMarks ? textOr(meta.full_marks, fmt(paper.total_marks)) : '',
  };
  return { ...values, hasAny: Object.values(values).some(Boolean) };
}

function OptionMarker({ marker }) {
  if (marker.circle) {
    return (
      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-slate-500 text-[10px] font-semibold leading-none text-slate-700">
        {marker.label}
      </span>
    );
  }
  return <span className="shrink-0 font-semibold text-slate-500">{marker.label}</span>;
}

function QuestionMarker({ marker }) {
  if (marker.circle) {
    return (
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-slate-500 bg-transparent text-[11px] font-semibold leading-none text-slate-700">
        {marker.label}
      </span>
    );
  }
  return <span className="shrink-0 text-[13px] font-semibold text-slate-600">{marker.label}</span>;
}

function CategoryHeader({ q, layout, texts, editing = false, onDescription }) {
  const { questionPt } = paperFontSizes(layout);
  const title = textOr(q.type);
  const hint = textOr(q.type_description) || categoryHint(q.kind, texts);
  if (!title && !hint && !editing) return null;
  return (
    <div className="mb-2 border-b border-slate-300 pb-1.5 pt-0.5">
      {title && (
        <h4
          className="font-bold leading-snug text-slate-900"
          style={{ fontSize: `${Math.round((questionPt + 0.5) * 10) / 10}pt` }}
        >
          {title}
        </h4>
      )}
      {editing ? (
        <div className="mt-1">
          <span className={EDIT_LABEL}>বিভাগের নির্দেশনা</span>
          <input
            className={EDIT_INPUT}
            value={q.type_description ?? ''}
            onChange={(e) => onDescription?.(e.target.value)}
            placeholder={categoryHint(q.kind, texts)}
          />
        </div>
      ) : (
        hint && (
          <p
            className="mt-0.5 leading-snug text-slate-500"
            style={{ fontSize: `${Math.round(questionPt * 0.86 * 10) / 10}pt` }}
          >
            {hint}
          </p>
        )
      )}
    </div>
  );
}

function PaperHeader({ paper, layout, fmt, values, editing, onInstitute, onMeta }) {
  const inst = paper.institute || {};
  const meta = paper.meta || {};
  const h = layout.headings || {};
  if (!values.hasAny && !editing) return null;

  const classValue = textOr(meta.class_name, values.class);
  const subjectValue = textOr(meta.subject_name, values.subject);
  const introValue = textOr(meta.introduction);
  const timeValue = textOr(meta.time, values.time);
  const fullMarksValue = textOr(meta.full_marks, values.fullMarks);
  const showMarksRow =
    (h.time || h.fullMarks) && (editing || values.time || values.fullMarks);
  const { headerPt, titlePt } = paperFontSizes(layout);
  const texts = paperTexts(layout.paperLang);

  return (
    <div className="border-b border-slate-400 pb-3 text-center">
      {h.institute &&
        (editing ? (
          <input
            className={cn(EDIT_INPUT, 'text-center text-xl font-bold')}
            value={inst.name || ''}
            onChange={(e) => onInstitute({ name: e.target.value })}
            placeholder="প্রতিষ্ঠানের নাম"
          />
        ) : values.institute ? (
          <h2
            className="text-xl font-bold tracking-tight text-slate-900"
            style={{ fontSize: `${titlePt}pt` }}
          >
            {values.institute}
          </h2>
        ) : null)}

      {h.introduction &&
        (editing ? (
          <input
            className={cn(EDIT_INPUT, 'mt-1 w-full text-center')}
            value={introValue}
            onChange={(e) => onMeta({ introduction: e.target.value })}
            placeholder="পরীক্ষা বা সাজেশন লিখুন"
          />
        ) : values.introduction ? (
          <p
            className="mt-0.5 w-full whitespace-pre-wrap text-center text-slate-700"
            style={{ fontSize: `${headerPt}pt` }}
          >
            {values.introduction}
          </p>
        ) : null)}

      {h.class &&
        (editing ? (
          <label className="mt-1 flex items-center justify-center gap-1 text-sm font-medium text-slate-700">
            <span className="shrink-0">{texts.class}:</span>
            <input
              className={cn(EDIT_INPUT, 'max-w-[16rem] text-center text-sm font-medium')}
              value={classValue}
              onChange={(e) => onMeta({ class_name: e.target.value })}
              placeholder="দশম"
            />
          </label>
        ) : values.class ? (
          <p className="mt-0.5 font-medium text-slate-700" style={{ fontSize: `${headerPt}pt` }}>
            <span className="font-semibold">{texts.class}:</span> {values.class}
          </p>
        ) : null)}

      {h.subject &&
        (editing ? (
          <label className="mt-1 flex items-center justify-center gap-1 text-sm font-medium text-slate-700">
            <span className="shrink-0">{texts.subject}:</span>
            <input
              className={cn(EDIT_INPUT, 'max-w-[16rem] text-center text-sm font-medium')}
              value={subjectValue}
              onChange={(e) => onMeta({ subject_name: e.target.value })}
              placeholder="গণিত"
            />
          </label>
        ) : values.subject ? (
          <p className="mt-0.5 font-medium text-slate-700" style={{ fontSize: `${headerPt}pt` }}>
            <span className="font-semibold">{texts.subject}:</span> {values.subject}
          </p>
        ) : null)}

      {showMarksRow && (
        <div
          className="mt-1 flex items-baseline justify-between gap-4 font-semibold text-slate-800"
          style={{ fontSize: `${headerPt}pt` }}
        >
          {h.time &&
            (editing ? (
              <label className="flex items-center gap-1">
                <span>{texts.time}:</span>
                <input
                  className={cn(EDIT_INPUT, 'w-24')}
                  value={timeValue}
                  onChange={(e) => onMeta({ time: e.target.value })}
                  placeholder="১ ঘণ্টা"
                />
              </label>
            ) : values.time ? (
              <span>{texts.time}: {values.time}</span>
            ) : null)}
          {h.fullMarks &&
            (editing ? (
              <label className="ml-auto flex items-center gap-1">
                <span>{texts.fullMarks}:</span>
                <input
                  className={cn(EDIT_INPUT, 'w-20 text-right')}
                  value={fullMarksValue}
                  onChange={(e) => onMeta({ full_marks: e.target.value })}
                  placeholder={fmt(paper.total_marks)}
                />
              </label>
            ) : values.fullMarks ? (
              <span className={cn(h.time && values.time ? '' : 'ml-auto')}>
                {texts.fullMarks}: {values.fullMarks}
              </span>
            ) : null)}
        </div>
      )}
    </div>
  );
}

function QuestionBlock({
  q,
  index,
  layout,
  editing,
  showAnswers,
  onChange,
  onImage,
  onAnswerImage,
  onRemove,
  narrow: forceNarrow,
}) {
  const dir = q.dir || dirOf(q.lang);
  const narrow = forceNarrow ?? (layout.columns === 2 || layout.pageSize === 'A5');
  const { questionPt } = paperFontSizes(layout);
  const ownPt = questionPtOf(q);
  const effectivePt = ownPt > 0 ? ownPt : questionPt;
  const optionPt = Math.round(effectivePt * 0.95 * 10) / 10;
  const smallPt = Math.round(effectivePt * 0.86 * 10) / 10;
  const questionAlign = q.align || layout.align || '';
  const answerAlign = q.answer_align || questionAlign;
  const solutionAlign = q.description_align || questionAlign;
  const questionTextAlign = questionAlign || undefined;
  const answerTextAlign = answerAlign || undefined;
  const solutionTextAlign = solutionAlign || undefined;
  const texts = paperTexts(layout.paperLang);
  const showMarks = !!layout.showQuestionMarks;
  const marksLabel = formatNumber(Number(q.marks) || 0, layout.numberFormat);
  const stretch =
    editing ||
    !questionAlign ||
    questionAlign === 'justify' ||
    (showMarks && questionAlign !== 'center');
  const reverseMarker = questionAlign === 'right' && !editing;
  const [confirmRemove, setConfirmRemove] = useState(false);

  return (
    <div
      className="flex gap-2"
      style={{
        flexDirection: reverseMarker ? 'row-reverse' : 'row',
        justifyContent: questionAlign === 'center' ? 'center' : 'flex-start',
      }}
    >
      <QuestionMarker
        marker={questionMarker(
          q.number ?? index + 1,
          layout.questionMarkerStyle,
          layout.numberFormat
        )}
      />
      <div
        className={cn('min-w-0', stretch ? 'flex-1' : 'max-w-full')}
        style={{ textAlign: questionTextAlign }}
      >
        {editing ? (
          <div className="space-y-2 rounded-lg border border-indigo-100 bg-indigo-50/30 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white/70 px-2 py-1.5">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1">
                  <span className={EDIT_LABEL}>আকার</span>
                  <button
                    type="button"
                    onClick={() => onChange({ font_pt: clampPt(effectivePt - 0.5) })}
                    className="grid h-6 w-6 place-items-center rounded border border-indigo-200 bg-white text-sm font-semibold text-indigo-700 hover:bg-indigo-50"
                    aria-label="এই প্রশ্নের লেখা ছোট করুন"
                  >
                    −
                  </button>
                  <span className="w-14 text-center text-xs font-semibold text-slate-700">
                    {bnNum(effectivePt)} pt
                  </span>
                  <button
                    type="button"
                    onClick={() => onChange({ font_pt: clampPt(effectivePt + 0.5) })}
                    className="grid h-6 w-6 place-items-center rounded border border-indigo-200 bg-white text-sm font-semibold text-indigo-700 hover:bg-indigo-50"
                    aria-label="এই প্রশ্নের লেখা বড় করুন"
                  >
                    +
                  </button>
                  {ownPt > 0 && (
                    <button
                      type="button"
                      onClick={() => onChange({ font_pt: 0 })}
                      className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
                      title="পুরো প্রশ্নপত্রের আকার ব্যবহার করুন"
                    >
                      অটো
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={EDIT_LABEL}>সাজানো</span>
                  {[
                    ['প্রশ্ন', 'align'],
                    ['উত্তর', 'answer_align'],
                    ['সমাধান', 'description_align'],
                  ].map(([label, key]) => (
                    <label
                      key={key}
                      className="flex items-center gap-1 text-[10px] font-medium text-slate-600"
                    >
                      <span>{label}</span>
                      <select
                        value={q[key] || ''}
                        onChange={(e) => onChange({ [key]: e.target.value })}
                        className="rounded border border-indigo-200 bg-white px-1 py-0.5 text-[10px] text-slate-700 outline-none focus:border-indigo-400"
                      >
                        {PER_QUESTION_ALIGNS.map((option) => (
                          <option key={option.value || 'auto'} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </div>
              {onRemove &&
                (confirmRemove ? (
                  <span className="inline-flex items-center gap-1">
                    <span className="text-[10px] font-medium text-rose-600">
                      সরিয়ে ফেলবেন?
                    </span>
                    <button
                      type="button"
                      onClick={onRemove}
                      className="rounded-md border border-rose-300 bg-rose-600 px-2 py-1 text-[10px] font-medium text-white hover:bg-rose-700"
                    >
                      হ্যাঁ
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(false)}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
                    >
                      বাতিল
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1 text-[10px] font-medium text-rose-600 hover:bg-rose-50"
                  >
                    <Icon name="trash" className="h-3.5 w-3.5" />
                    প্রশ্ন সরান
                  </button>
                ))}
            </div>

            <EditField label="প্রশ্নের লেখা · মার্কডাউন">
              <MarkdownEditor
                rows={3}
                value={q.text || ''}
                onChange={(v) => onChange({ text: v })}
                dir={dir}
                align={questionTextAlign}
                placeholder="প্রশ্নের লেখা"
              />
            </EditField>

            <div className="grid gap-2 sm:grid-cols-[1fr_6rem]">
              <EditField label="গণিত · LaTeX">
                <input
                  dir="ltr"
                  className={EDIT_INPUT}
                  value={q.math || ''}
                  onChange={(e) => onChange({ math: e.target.value })}
                  placeholder="ঐচ্ছিক"
                />
              </EditField>
              <EditField label="নম্বর">
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  className={EDIT_INPUT}
                  value={q.marks ?? 1}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    onChange({
                      marks: Number.isFinite(value) && value >= 0 ? value : 0,
                    });
                  }}
                />
              </EditField>
            </div>

            <div>
              <span className={EDIT_LABEL}>প্রশ্নের চিত্র</span>
              {q.image_url ? (
                <div className="flex flex-wrap items-start gap-2">
                  <img
                    src={q.image_url}
                    alt="প্রশ্নের চিত্র"
                    className="max-h-28 rounded object-contain"
                  />
                  <div className="flex flex-wrap gap-1">
                    <label className="cursor-pointer rounded-md border border-indigo-200 bg-white px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50">
                      প্রশ্নের চিত্র বদলান
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/gif,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) onImage(file);
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => onChange({ image_url: null })}
                      className="rounded-md border border-rose-200 bg-white px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                    >
                      প্রশ্নের চিত্র সরান
                    </button>
                  </div>
                </div>
              ) : (
                <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed border-indigo-200 bg-white px-3 py-2 text-xs text-indigo-600 hover:bg-indigo-50">
                  প্রশ্নের চিত্র যোগ করুন
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) onImage(file);
                    }}
                  />
                </label>
              )}
            </div>

            {q.kind === 'mcq' && Array.isArray(q.options) && (
              <div className="space-y-1">
                <span className={EDIT_LABEL}>বিকল্প · সঠিকটি বাছুন</span>
                {q.options.map((option, i) => {
                  const correct = Number(q.correct_option) === i + 1;
                  return (
                    <label
                      key={i}
                      className={cn(
                        'flex items-center gap-2 rounded-md border bg-white px-2 py-1',
                        correct
                          ? 'border-emerald-300 ring-1 ring-emerald-100'
                          : 'border-slate-200'
                      )}
                    >
                      <input
                        type="radio"
                        checked={correct}
                        onChange={() => onChange({ correct_option: i + 1 })}
                        className="h-3.5 w-3.5 accent-emerald-600"
                      />
                      <span className="w-5 shrink-0 text-center text-xs font-semibold text-slate-500">
                        {optionMarker(i, layout.markerStyle, layout.numberFormat).label}
                      </span>
                      <input
                        dir={dir}
                        className={cn(EDIT_INPUT, 'border-0 px-1 py-0.5 focus:ring-0')}
                        value={option}
                        onChange={(e) => {
                          const options = [...q.options];
                          options[i] = e.target.value;
                          onChange({ options });
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            )}

            {q.kind === 'true_false' && (
              <EditField label="সঠিক উত্তর">
                <select
                  className={EDIT_INPUT}
                  value={String(q.answer) === 'false' ? 'false' : 'true'}
                  onChange={(e) => onChange({ answer: e.target.value })}
                >
                  <option value="true">সত্য</option>
                  <option value="false">মিথ্যা</option>
                </select>
              </EditField>
            )}

            {q.kind !== 'mcq' && q.kind !== 'true_false' && (
              <EditField label="আদর্শ উত্তর">
                <MarkdownEditor
                  rows={2}
                  value={q.answer ?? ''}
                  onChange={(v) => onChange({ answer: v })}
                  dir={dir}
                  align={answerTextAlign}
                  placeholder="ঐচ্ছিক"
                />
              </EditField>
            )}

            <div>
              <span className={EDIT_LABEL}>উত্তরের চিত্র</span>
              {q.answer_image_url ? (
                <div className="flex flex-wrap items-start gap-2">
                  <img
                    src={q.answer_image_url}
                    alt="উত্তরের চিত্র"
                    className="max-h-28 rounded object-contain"
                  />
                  <div className="flex flex-wrap gap-1">
                    <label className="cursor-pointer rounded-md border border-indigo-200 bg-white px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50">
                      উত্তরের চিত্র বদলান
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/gif,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) onAnswerImage(file);
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => onChange({ answer_image_url: null })}
                      className="rounded-md border border-rose-200 bg-white px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                    >
                      উত্তরের চিত্র সরান
                    </button>
                  </div>
                </div>
              ) : (
                <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed border-indigo-200 bg-white px-3 py-2 text-xs text-indigo-600 hover:bg-indigo-50">
                  উত্তরের চিত্র যোগ করুন
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) onAnswerImage(file);
                    }}
                  />
                </label>
              )}
            </div>

            <EditField label="ব্যাখ্যা / সমাধান">
              <MarkdownEditor
                rows={2}
                value={q.description ?? ''}
                onChange={(v) => onChange({ description: v })}
                dir={dir}
                align={solutionTextAlign}
                placeholder="ঐচ্ছিক"
              />
            </EditField>
          </div>
        ) : (
          <>
            {q.text && (
              <Markdown
                dir={dir}
                style={{ fontSize: `${effectivePt}pt`, textAlign: questionTextAlign }}
                className={cn(
                  'leading-relaxed text-slate-800',
                  dir === 'rtl' ? 'rtl-text' : 'ltr-text'
                )}
              >
                {q.text}
              </Markdown>
            )}
            {q.math && (
              <MathTex
                tex={q.math}
                display
                style={{ fontSize: `${effectivePt}pt`, textAlign: questionTextAlign }}
                className="mt-1 text-slate-700"
              />
            )}
            {q.image_url && (
              <img
                src={q.image_url}
                alt="প্রশ্নের চিত্র"
                className="mt-2 max-h-52 rounded object-contain"
              />
            )}

            {q.options && q.options.length > 0 && (
              <ol
                className={cn(
                  'mt-1.5 grid gap-1 text-slate-700',
                  narrow ? 'grid-cols-1' : 'grid-cols-2'
                )}
                style={{ fontSize: `${optionPt}pt` }}
              >
                {q.options.map((opt, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <OptionMarker
                      marker={optionMarker(i, layout.markerStyle, layout.numberFormat)}
                    />
                    <Markdown
                      inline
                      dir={dir}
                      style={{ fontSize: `${optionPt}pt`, textAlign: questionTextAlign }}
                      className="text-slate-700"
                    >
                      {opt}
                    </Markdown>
                  </li>
                ))}
              </ol>
            )}

            {showAnswers && q.answer != null && q.kind !== 'mcq' && (
              <div
                className="mt-1 font-medium text-emerald-700"
                style={{ fontSize: `${smallPt}pt`, textAlign: answerTextAlign }}
              >
                {texts.answer}:{' '}
                <Markdown
                  inline
                  dir={dir}
                  style={{ fontSize: `${smallPt}pt`, textAlign: answerTextAlign }}
                  className="font-medium text-emerald-700"
                >
                  {String(q.answer)}
                </Markdown>
              </div>
            )}
            {showAnswers && q.answer_image_url && (
              <div className="mt-1" style={{ textAlign: answerTextAlign }}>
                <img
                  src={q.answer_image_url}
                  alt="উত্তরের চিত্র"
                  className="max-h-44 rounded object-contain"
                />
              </div>
            )}
            {showAnswers && q.description && (
              <Markdown
                dir={dir}
                style={{ fontSize: `${smallPt}pt`, textAlign: solutionTextAlign }}
                className="mt-1 text-slate-500"
              >
                {q.description}
              </Markdown>
            )}
          </>
        )}
      </div>
      {showMarks && (
        <span
          className="shrink-0 self-start whitespace-nowrap rounded border border-slate-300 bg-white px-1.5 py-0.5 font-semibold leading-none text-slate-600"
          style={{ fontSize: `${smallPt}pt` }}
          title={texts.marks}
          aria-label={`${texts.marks} ${marksLabel}`}
        >
          {marksLabel}
        </span>
      )}
    </div>
  );
}

function AnswerKeyBlock({ entries: answerKey, layout, fmt, grouped = false }) {
  const entries = answerKey || [];
  if (!entries.length) return null;
  const { questionPt } = paperFontSizes(layout);
  const texts = paperTexts(layout.paperLang);
  const gridClass = cn(
    'grid gap-1 text-slate-700',
    layout.pageSize === 'A5' ? 'grid-cols-2' : 'grid-cols-4'
  );

  const groups = [];
  if (grouped) {
    const byCategory = new Map();
    entries.forEach((entry) => {
      const key = `${entry.groupIndex ?? 0}|${entry.type ?? ''}`;
      if (!byCategory.has(key)) {
        byCategory.set(key, { type: entry.type, items: [] });
      }
      byCategory.get(key).items.push(entry);
    });
    groups.push(...byCategory.values());
  } else {
    groups.push({ type: '', items: entries });
  }

  const renderEntry = (a) => {
    const marker = a.correct_option
      ? optionMarker(
          a.correct_option - 1,
          layout.markerStyle,
          layout.numberFormat
        )
      : null;
    return (
      <p key={`${a.groupIndex ?? 0}-${a.type ?? ''}-${a.number}`}>
        <span className="font-semibold">{fmt(a.number)}.</span>{' '}
        {a.answer != null && (
          <Markdown
            inline
            style={{ fontSize: `${questionPt}pt` }}
            className="text-slate-700"
          >
            {String(a.answer)}
          </Markdown>
        )}
        {marker && (
          <span className="ml-1 text-xs text-slate-500">({marker.label})</span>
        )}
      </p>
    );
  };

  return (
    <div className="rounded-lg border border-slate-300 p-3">
      <h4 className="mb-1.5 text-sm font-semibold text-slate-800">
        {texts.answerKey}
      </h4>
      <div className="space-y-2">
        {groups.map((group, index) => (
          <div key={`${group.type}-${index}`}>
            {grouped && groups.length > 1 && group.type && (
              <p className="mb-1 text-xs font-semibold text-slate-600">
                {group.type}
              </p>
            )}
            <div className={gridClass} style={{ fontSize: `${questionPt}pt` }}>
              {group.items.map(renderEntry)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PageWatermark({ watermark, logo, image, textScale = 1 }) {
  if (!watermark || watermark.mode === 'none') return null;
  const mode = watermark.mode;
  const size = Math.min(100, Math.max(5, Number(watermark.size) || 55));
  const opacity = Math.min(100, Math.max(0, Number(watermark.opacity) || 0)) / 100;
  const textSize =
    Math.min(400, Math.max(8, Number(watermark.textSize) || 96)) * textScale;
  const filter = watermark.grayscale ? 'grayscale(1)' : 'none';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center overflow-hidden"
    >
      {mode === 'logo' && logo && (
        <img
          src={logo}
          alt=""
          className="pointer-events-none select-none object-contain"
          style={{ width: `${size}%`, maxHeight: '80%', opacity, filter }}
        />
      )}
      {mode === 'image' && image && (
        <img
          src={image}
          alt=""
          className="pointer-events-none select-none object-contain"
          style={{ width: `${size}%`, maxHeight: '80%', opacity, filter }}
        />
      )}
      {mode === 'text' && watermark.text && (
        <span
          className="pointer-events-none select-none whitespace-nowrap font-bold"
          style={{
            transform: `rotate(${Number(watermark.angle) || 0}deg)`,
            fontSize: `${textSize}px`,
            color: watermark.color,
            opacity,
            lineHeight: 1.15,
          }}
        >
          {watermark.text}
        </span>
      )}
    </div>
  );
}

export function PaperView({ paper, ...props }) {
  if (!paper) return null;
  return <PaperContent paper={paper} {...props} />;
}

function PaperContent({
  paper: initialPaper,
  onBack,
  backLabel = 'ফিরে যান',
  layout = DEFAULT_LAYOUT,
  onChange,
}) {
  const toast = useToast();
  const [paper, setPaper] = useState(initialPaper);
  const [editing, setEditing] = useState(false);
  const [saveState, setSaveState] = useState('idle');
  const latestRef = useRef(initialPaper);
  const dirtyRef = useRef(false);
  const timerRef = useRef(null);
  const syncToBankRef = useRef(false);
  const editedFieldsRef = useRef(new Map());
  const editedTypesRef = useRef(new Map());
  const [syncToBank, setSyncToBank] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  useEffect(() => {
    setPaper(initialPaper);
    latestRef.current = initialPaper;
    dirtyRef.current = false;
    editedFieldsRef.current = new Map();
    editedTypesRef.current = new Map();
    setSaveState('idle');
    // Only reload when a different paper arrives.
  }, [initialPaper?.id, initialPaper?.generated_at]);

  const syncQuestionsToBank = async (current) => {
    const entries = [...editedFieldsRef.current.entries()];
    if (!entries.length) return;
    editedFieldsRef.current = new Map();
    const byId = new Map(
      (current?.questions || []).map((question) => [question.id, question])
    );
    for (const [id, fields] of entries) {
      const question = byId.get(id);
      if (!question || question.id == null) continue;
      const payload = {};
      for (const key of fields) {
        if (
          [
            'image_url',
            'answer_image_url',
            'number',
            'id',
            'kind',
            'type',
            'dir',
          ].includes(key)
        )
          continue;
        if (key === 'text' || key === 'math') payload[key] = question[key] || '';
        else if (key === 'description') payload[key] = question.description ?? '';
        else if (key === 'answer') {
          payload.answer = question.answer == null ? '' : String(question.answer);
        } else if (key === 'marks') payload.marks = Number(question.marks) || 0;
        else payload[key] = question[key];
      }
      if (question.kind === 'mcq' && (fields.has('options') || fields.has('correct_option'))) {
        if (!Array.isArray(question.options) || question.options.length !== 4) continue;
        if (!question.correct_option) continue;
        payload.options = question.options;
        payload.correct_option = question.correct_option;
      }
      if (fields.has('image_url')) {
        if (question.image_url && question.image_url.startsWith('data:')) {
          payload.image = {
            data_base64: question.image_url.slice(question.image_url.indexOf(',') + 1),
            filename: '',
          };
        } else if (question.image_url == null) {
          payload.remove_image = true;
        }
      }
      if (fields.has('answer_image_url')) {
        if (
          question.answer_image_url &&
          question.answer_image_url.startsWith('data:')
        ) {
          payload.answer_image = {
            data_base64: question.answer_image_url.slice(
              question.answer_image_url.indexOf(',') + 1
            ),
            filename: '',
          };
        } else if (question.answer_image_url == null) {
          payload.remove_answer_image = true;
        }
      }
      if (Object.keys(payload).length === 0) continue;
      try {
        await API.questions.update(id, payload);
      } catch (error) {
        toast.error(error.message);
      }
    }
  };

  const syncTypesToBank = async () => {
    const entries = [...editedTypesRef.current.entries()];
    if (!entries.length) return;
    editedTypesRef.current = new Map();
    for (const [id, description] of entries) {
      try {
        await API.types.update(id, { description });
      } catch (error) {
        toast.error(error.message);
      }
    }
  };

  const saveNow = async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const current = latestRef.current;
    if (!dirtyRef.current || !current) return;
    if (!current.id) {
      dirtyRef.current = false;
      return;
    }
    dirtyRef.current = false;
    setSaveState('saving');
    try {
      await API.papers.update(current.id, current);
      if (syncToBankRef.current) {
        await syncQuestionsToBank(current);
      }
      // A category description belongs to the question type, so keep the type
      // in sync even when question-level sync is disabled.
      await syncTypesToBank();
      setSaveState('saved');
    } catch (error) {
      dirtyRef.current = true;
      setSaveState('error');
      toast.error(error.message);
    }
  };

  useEffect(() => {
    if (!dirtyRef.current || !paper?.id) return undefined;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      saveNow();
    }, 700);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [paper]);

  useEffect(
    () => () => {
      if (dirtyRef.current && latestRef.current?.id) {
        API.papers.update(latestRef.current.id, latestRef.current).catch(() => {});
      }
      syncTypesToBank();
    },
    []
  );

  const apply = (next) => {
    latestRef.current = next;
    dirtyRef.current = true;
    if (next?.id) setSaveState('saving');
    setPaper(next);
    onChange?.(next);
  };

  const patch = (updater) => apply(updater(latestRef.current));
  const patchInstitute = (changes) =>
    patch((prev) => ({
      ...prev,
      institute: { ...(prev.institute || {}), ...changes },
    }));
  const patchMeta = (changes) =>
    patch((prev) => ({ ...prev, meta: { ...(prev.meta || {}), ...changes } }));
  const patchQuestion = (index, changes) =>
    patch((prev) => {
      const target = (prev.questions || [])[index];
      if (target?.id != null) {
        const fields = editedFieldsRef.current.get(target.id) || new Set();
        Object.keys(changes).forEach((key) => fields.add(key));
        editedFieldsRef.current.set(target.id, fields);
      }
      const questions = (prev.questions || []).map((q, i) => {
        if (i !== index) return q;
        const next = { ...q, ...changes };
        if (next.kind === 'mcq') {
          const correct = Number(next.correct_option);
          if (
            Array.isArray(next.options) &&
            correct >= 1 &&
            correct <= next.options.length
          ) {
            next.answer = next.options[correct - 1];
          }
        }
        return next;
      });
      return withTotals({ ...prev, questions });
    });

  const patchImage = async (index, file) => {
    if (file.size > MAX_IMAGE) {
      toast.error('ছবিটি ৫ মেগাবাইট বা তার কম হতে হবে');
      return;
    }
    try {
      const image_url = await readAsDataUrl(file);
      patchQuestion(index, { image_url });
    } catch {
      toast.error('ছবি পড়া যায়নি');
    }
  };

  const patchAnswerImage = async (index, file) => {
    if (file.size > MAX_IMAGE) {
      toast.error('ছবিটি ৫ মেগাবাইট বা তার কম হতে হবে');
      return;
    }
    try {
      const answer_image_url = await readAsDataUrl(file);
      patchQuestion(index, { answer_image_url });
    } catch {
      toast.error('ছবি পড়া যায়নি');
    }
  };

  const insertQuestions = (items) => {
    if (!items || !items.length) {
      setAddOpen(false);
      return;
    }
    patch((prev) => {
      const existing = new Set((prev.questions || []).map((question) => question.id));
      const fresh = items.filter((question) => !existing.has(question.id));
      if (!fresh.length) return prev;
      return withTotals({
        ...prev,
        questions: [...(prev.questions || []), ...fresh],
      });
    });
    setAddOpen(false);
  };

  const removeQuestion = (index) =>
    patch((prev) => {
      const questions = (prev.questions || []).filter((_, i) => i !== index);
      return withTotals({ ...prev, questions });
    });

  const patchCategoryDescription = (q, value) =>
    patch((prev) => {
      const key = categoryKey(q);
      if (q.type_id != null && (q.type_description || '') !== value) {
        editedTypesRef.current.set(q.type_id, value);
      }
      return {
        ...prev,
        questions: (prev.questions || []).map((question) =>
          categoryKey(question) === key
            ? { ...question, type_description: value }
            : question
        ),
      };
    });

  const finishEditing = async () => {
    await saveNow();
    setEditing(false);
  };

  const printPaper = async () => {
    await saveNow();
    setEditing(false);
    setTimeout(() => window.print(), 60);
  };

  const l = {
    ...DEFAULT_LAYOUT,
    ...layout,
    headings: { ...DEFAULT_LAYOUT.headings, ...(layout?.headings || {}) },
    watermark: watermarkSettings(layout?.watermark),
  };
  const rawQuestions = paper.questions || [];
  const groupByCategory = l.sortByCategory !== false;
  const restartNumbering =
    groupByCategory && l.restartNumberingPerCategory !== false;
  const viewItems = groupByCategory
    ? groupQuestionsByCategory(
        rawQuestions,
        restartNumbering,
        l.categoryOrder
      )
    : plainQuestionItems(rawQuestions);
  const viewAnswerKey = buildAnswerKey(viewItems);
  const dims = pageDimensions(l);
  const margin = Math.min(40, Math.max(5, Number(l.margin) || 14));
  const contentWidth = dims.width - margin * 2;
  const twoCols = l.columns === 2;
  const colWidth = twoCols ? (contentWidth - COLUMN_GAP_MM) / 2 : contentWidth;
  const copyWidth = (contentWidth - COPY_GAP_MM) / 2;
  const twoUpCandidate = l.orientation === 'landscape' && !!l.twoUp && !editing;
  const pageName = PAGE_SIZES[l.pageSize]?.label || 'A4';
  const orientationName = l.orientation === 'landscape' ? 'আড়াআড়ি' : 'খাড়া';
  const fmt = (value) => formatNumber(value, l.numberFormat);
  const texts = paperTexts(l.paperLang);
  const header = headerValues(paper, l, fmt, texts);
  const headerTogglesOn = [
    'institute',
    'class',
    'subject',
    'introduction',
    'time',
    'fullMarks',
  ].some((key) => l.headings[key]);
  const headerShown = editing ? headerTogglesOn : header.hasAny;
  const answersVisible =
    typeof paper.include_answers === 'boolean'
      ? paper.include_answers
      : Array.isArray(paper.answer_key) && paper.answer_key.length > 0;
  const answerShown = l.headings.answerKey && viewAnswerKey.length > 0;
  const watermarkLogo = paper.institute?.logo_url || '';
  const watermarkImage = l.watermark.image || '';
  const questionGapMm = Math.min(20, Math.max(0, Number(l.questionGap) || 0));
  const questionGapStyle = { paddingBottom: `${questionGapMm}mm` };
  const subjectId = paper.meta?.subject_id ?? rawQuestions[0]?.subject_id ?? '';
  const lockedIds = new Set(
    rawQuestions.map((question) => question.id).filter((id) => id != null)
  );

  const measureRef = useRef(null);
  const pagesKeyRef = useRef('');
  const [pages, setPages] = useState([]);
  const [twoUpActive, setTwoUpActive] = useState(false);
  const twoUpView = twoUpActive && twoUpCandidate;

  useLayoutEffect(() => {
    const root = measureRef.current;
    if (!root) return;
    let alive = true;

    const measure = (selector) => {
      const container = root.querySelector(selector);
      if (!container) return null;
      const headerEl = container.querySelector('[data-measure="header"]');
      const answerEl = container.querySelector('[data-measure="answer"]');
      const questionEls = Array.from(container.querySelectorAll('[data-measure="q"]'));
      return {
        headerHeight: headerEl ? headerEl.getBoundingClientRect().height : 0,
        answerHeight: answerEl ? answerEl.getBoundingClientRect().height : 0,
        heights: questionEls.map((el) => el.getBoundingClientRect().height),
      };
    };

    const compute = () => {
      if (!alive) return;
      const contentHeight = (dims.height - margin * 2) * MM_TO_PX - PAGE_SLACK_PX;
      const normal = measure('[data-measure-root="normal"]');
      const normalPages = normal
        ? paginateQuestions(normal.heights, {
            contentHeight,
            headerHeight: normal.headerHeight,
            hasHeader: headerShown,
            columns: twoCols ? 2 : 1,
            answerKey: answerShown && normal.answerHeight > 0,
          })
        : [];

      let nextPages = normalPages;
      let active = false;
      if (twoUpCandidate) {
        const copy = measure('[data-measure-root="two-up"]');
        if (copy) {
          const copyPages = paginateQuestions(copy.heights, {
            contentHeight,
            headerHeight: copy.headerHeight,
            hasHeader: headerShown,
            columns: 1,
            answerKey: answerShown && copy.answerHeight > 0,
          });
          if (copyPages.length === 1) {
            nextPages = copyPages;
            active = true;
          }
        }
      }

      const key = JSON.stringify({ twoUp: active, pages: nextPages });
      if (key !== pagesKeyRef.current) {
        pagesKeyRef.current = key;
        setTwoUpActive(active);
        setPages(nextPages);
      }
    };

    compute();
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(compute) : null;
    observer?.observe(root);
    if (document.fonts?.ready) document.fonts.ready.then(compute).catch(() => {});
    window.addEventListener('load', compute);

    return () => {
      alive = false;
      observer?.disconnect();
      window.removeEventListener('load', compute);
    };
  }, [
    paper,
    layout,
    dims.width,
    dims.height,
    margin,
    twoCols,
    headerShown,
    answerShown,
    editing,
    twoUpCandidate,
    copyWidth,
  ]);

  const headerProps = {
    paper,
    layout: l,
    fmt,
    values: header,
    editing,
    onInstitute: patchInstitute,
    onMeta: patchMeta,
  };
  const questionProps = (item, index) => ({
    q: item.q,
    index,
    layout: l,
    editing,
    showAnswers: answersVisible,
    onChange: (changes) => patchQuestion(item.sourceIndex, changes),
    onImage: (file) => patchImage(item.sourceIndex, file),
    onAnswerImage: (file) => patchAnswerImage(item.sourceIndex, file),
    onRemove: () => removeQuestion(item.sourceIndex),
  });
  const copyQuestionProps = (item, index) => ({
    ...questionProps(item, index),
    narrow: true,
  });
  const renderPaperItem = (item, index, props, keyPrefix) => (
    <div key={`${keyPrefix}-${item.q.id ?? index}`} style={questionGapStyle}>
      {item.groupStart && (
        <CategoryHeader
          q={item.q}
          layout={l}
          texts={texts}
          editing={editing}
          onDescription={(value) => patchCategoryDescription(item.q, value)}
        />
      )}
      <QuestionBlock {...props} />
    </div>
  );

  return (
    <div className="space-y-4 print:space-y-0">
      <style>{`@page { size: ${dims.width}mm ${dims.height}mm; margin: 0; }`}</style>

      <div
        ref={measureRef}
        aria-hidden="true"
        className="print:hidden"
        style={{
          position: 'fixed',
          left: '-10000px',
          top: 0,
          visibility: 'hidden',
          pointerEvents: 'none',
        }}
      >
        <div data-measure-root="normal" style={{ width: `${contentWidth}mm` }}>
          {headerShown && (
            <div data-measure="header" className="pb-4">
              <PaperHeader {...headerProps} />
            </div>
          )}
          {viewItems.map((item, index) => (
            <div
              key={`m-${item.q.id ?? index}`}
              data-measure="q"
              style={{ width: `${colWidth}mm`, ...questionGapStyle }}
            >
              {item.groupStart && (
                <CategoryHeader
                  q={item.q}
                  layout={l}
                  texts={texts}
                  editing={editing}
                  onDescription={(value) =>
                    patchCategoryDescription(item.q, value)
                  }
                />
              )}
              <QuestionBlock {...questionProps(item, index)} />
            </div>
          ))}
          {answerShown && (
            <div data-measure="answer" className="pt-2">
              <AnswerKeyBlock
                entries={viewAnswerKey}
                layout={l}
                fmt={fmt}
                grouped={restartNumbering}
              />
            </div>
          )}
        </div>

        {twoUpCandidate && (
          <div data-measure-root="two-up" style={{ width: `${copyWidth}mm` }}>
            {headerShown && (
              <div data-measure="header" className="pb-4">
                <PaperHeader {...headerProps} />
              </div>
            )}
            {viewItems.map((item, index) => (
              <div
                key={`m2-${item.q.id ?? index}`}
                data-measure="q"
                style={{ width: `${copyWidth}mm`, ...questionGapStyle }}
              >
                {item.groupStart && (
                  <CategoryHeader
                  q={item.q}
                  layout={l}
                  texts={texts}
                  editing={editing}
                  onDescription={(value) =>
                    patchCategoryDescription(item.q, value)
                  }
                />
                )}
                <QuestionBlock {...copyQuestionProps(item, index)} />
              </div>
            ))}
            {answerShown && (
              <div data-measure="answer" className="pt-2">
                <AnswerKeyBlock
                  entries={viewAnswerKey}
                  layout={l}
                  fmt={fmt}
                  grouped={restartNumbering}
                />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button variant="secondary" icon="arrowLeft" onClick={onBack}>
          {backLabel}
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="slate">
            {pageName} · {orientationName} ·{' '}
            {twoUpView ? '২ কপি' : `${fmt(l.columns)} কলাম`}
            {pages.length > 0 ? ` · ${fmt(pages.length)} পৃষ্ঠা` : ''}
          </Badge>
          <Badge tone="indigo">{fmt(paper.total_questions)}টি প্রশ্ন</Badge>
          <Badge tone="violet">{fmt(paper.total_marks)} নম্বর</Badge>
          {paper.id && <Badge tone="emerald">সংরক্ষিত #{fmt(paper.id)}</Badge>}
          {paper.id && saveState === 'saving' && (
            <Badge tone="amber">সংরক্ষণ হচ্ছে…</Badge>
          )}
          {paper.id && saveState === 'saved' && (
            <Badge tone="emerald">পরিবর্তন সংরক্ষিত</Badge>
          )}
          {paper.id && saveState === 'error' && (
            <Badge tone="rose">সংরক্ষণ ব্যর্থ</Badge>
          )}

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600">
            <input
              type="checkbox"
              checked={answersVisible}
              onChange={(e) =>
                patch((prev) => ({ ...prev, include_answers: e.target.checked }))
              }
              className="h-3.5 w-3.5 accent-indigo-600"
            />
            উত্তর দেখান
          </label>

          <Button
            variant="secondary"
            size="sm"
            icon="plus"
            onClick={() => setAddOpen(true)}
            disabled={!subjectId}
            title={subjectId ? 'আরও প্রশ্ন যোগ করুন' : 'এই প্রশ্নপত্রের বিষয় পাওয়া যায়নি'}
          >
            প্রশ্ন যোগ করুন
          </Button>

          {editing && paper.id && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800">
              <input
                type="checkbox"
                checked={syncToBank}
                onChange={(e) => {
                  setSyncToBank(e.target.checked);
                  syncToBankRef.current = e.target.checked;
                }}
                className="h-3.5 w-3.5 accent-emerald-600"
              />
              প্রশ্নব্যাংকেও হালনাগাদ করুন
            </label>
          )}

          <Button
            variant={editing ? 'primary' : 'secondary'}
            size="sm"
            icon={editing ? 'check' : 'pencil'}
            onClick={editing ? finishEditing : () => setEditing(true)}
          >
            {editing ? 'সম্পাদনা শেষ' : 'সম্পাদনা'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon="printer"
            onClick={printPaper}
          >
            মুদ্রণ
          </Button>
        </div>
      </div>

      {editing && (
        <p className="rounded-lg bg-indigo-50 px-3 py-2 text-xs text-indigo-700 print:hidden">
          প্রিভিউতে সরাসরি সম্পাদনা করুন — পরিবর্তনগুলো স্বয়ংক্রিয়ভাবে সংরক্ষিত হয়।
          “প্রশ্নব্যাংকেও হালনাগাদ করুন” চালু থাকলে সম্পাদিত প্রশ্ন মূল প্রশ্নব্যাংকেও
          সংরক্ষিত হবে; বন্ধ থাকলে শুধু এই প্রশ্নপত্রে পরিবর্তন থাকবে।
        </p>
      )}

      <div className="overflow-x-auto pb-2 print:overflow-visible print:pb-0">
        <div className="space-y-6 print:space-y-0">
          {pages.map((page, pageIndex) => (
            <section
              key={pageIndex}
              className={cn(
                'paper-sheet paper-page relative mx-auto flex flex-col overflow-hidden bg-white text-slate-900 shadow-xl ring-1 ring-slate-200 print:mx-0 print:shadow-none print:ring-0',
                pageIndex < pages.length - 1 && 'break-after-page'
              )}
              style={{
                width: `${dims.width}mm`,
                height: `${dims.height}mm`,
                padding: `${margin}mm`,
              }}
            >
              {twoUpView ? (
                <div
                  className="relative z-10 flex min-h-0 flex-1"
                  style={{ columnGap: `${COPY_GAP_MM}mm` }}
                >
                  {[0, 1].map((copyIndex) => (
                    <div
                      key={copyIndex}
                      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
                    >
                      <PageWatermark
                        watermark={l.watermark}
                        logo={watermarkLogo}
                        image={watermarkImage}
                        textScale={copyWidth / contentWidth}
                      />

                      {page.header && (
                        <div className="relative z-10 shrink-0 pb-4">
                          <PaperHeader {...headerProps} />
                        </div>
                      )}

                      <div className="relative z-10 min-h-0 flex-1">
                        {(page.questions || []).map((questionIndex) => {
                          const item = viewItems[questionIndex];
                          if (!item) return null;
                          return renderPaperItem(
                            item,
                            questionIndex,
                            copyQuestionProps(item, questionIndex),
                            `copy-${copyIndex}`
                          );
                        })}
                      </div>

                      {l.showPageNumbers !== false && (
                        <span
                          className="absolute left-0 right-0 z-10 text-center text-[10px] text-slate-400"
                          style={{ bottom: '2mm' }}
                        >
                          {fmt(pageIndex + 1)} / {fmt(pages.length)}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <PageWatermark
                    watermark={l.watermark}
                    logo={watermarkLogo}
                    image={watermarkImage}
                  />

                  {page.header && (
                    <div className="relative z-10 shrink-0 pb-4">
                      <PaperHeader {...headerProps} />
                    </div>
                  )}

                  {page.answerKey ? (
                    <div className="relative z-10 min-h-0 flex-1">
                      <AnswerKeyBlock
                        entries={viewAnswerKey}
                        layout={l}
                        fmt={fmt}
                        grouped={restartNumbering}
                      />
                    </div>
                  ) : twoCols ? (
                    <div
                      className="relative z-10 grid min-h-0 flex-1"
                      style={{
                        gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)',
                        columnGap: `${COLUMN_GAP_MM}mm`,
                      }}
                    >
                      {(page.columns || []).map((column, columnIndex) => (
                        <div key={columnIndex} className="min-w-0">
                          {column.map((questionIndex) => {
                            const item = viewItems[questionIndex];
                            if (!item) return null;
                            return renderPaperItem(
                              item,
                              questionIndex,
                              questionProps(item, questionIndex),
                              `col-${columnIndex}`
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="relative z-10 min-h-0 flex-1">
                      {(page.questions || []).map((questionIndex) => {
                        const item = viewItems[questionIndex];
                        if (!item) return null;
                        return renderPaperItem(
                          item,
                          questionIndex,
                          questionProps(item, questionIndex),
                          'page'
                        );
                      })}
                    </div>
                  )}

                  {l.showPageNumbers !== false && (
                    <span
                      className="absolute left-0 right-0 z-10 text-center text-[10px] text-slate-400"
                      style={{ bottom: '2mm' }}
                    >
                      {fmt(pageIndex + 1)} / {fmt(pages.length)}
                    </span>
                  )}
                </>
              )}
            </section>
          ))}
        </div>
      </div>

      {addOpen && (
        <AddQuestionsModal
          subjectId={subjectId}
          lockedIds={lockedIds}
          onClose={() => setAddOpen(false)}
          onAdd={insertQuestions}
        />
      )}
    </div>
  );
}
