import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useToast } from '../../context/ToastContext.jsx';
import { API } from '../../lib/api.js';
import {
  DEFAULT_LAYOUT,
  PAGE_SIZES,
  categoryHint,
  categoryKey,
  compareCategories,
  formatNumber,
  optionMarker,
  pageDimensions,
  paginateQuestions,
  paperBodyMargins,
  paperFontSizes,
  paperTexts,
  questionMarker,
  questionMarkerStyleForCategory,
  watermarkSettings,
} from '../../lib/paperLayout.js';
import { cn, dirOf } from '../../lib/utils.js';
import { Markdown } from '../markdown/Markdown.jsx';
import { MathTex } from '../markdown/MathTex.jsx';
import { Badge, Button } from '../ui/index.js';
import { Icon } from '../Icon.jsx';
import { AddQuestionsModal } from './AddQuestionsModal.jsx';
import { PaperQuestionEditor } from './PaperQuestionEditor.jsx';

const MM_TO_PX = 96 / 25.4;
const COLUMN_GAP_MM = 8;
const COPY_GAP_MM = 10;
const PAGE_SLACK_PX = 2;
const MIN_MARGIN_MM = 0;
const MAX_MARGIN_MM = 60;

const EDIT_INPUT =
  'w-full rounded-md border border-indigo-200 bg-white px-2 py-1 text-[13px] leading-relaxed text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100';
const EDIT_LABEL =
  'mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-indigo-500';

function clampMm(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return MIN_MARGIN_MM;
  return Math.min(MAX_MARGIN_MM, Math.max(MIN_MARGIN_MM, Math.round(n * 10) / 10));
}

function positiveSerial(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

function boolOrNull(value) {
  if (value === true) return true;
  if (value === false) return false;
  return null;
}

function resolveVisibility(override, globalDefault) {
  if (override === true) return true;
  if (override === false) return false;
  return !!globalDefault;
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

function normalizeMarksText(value) {
  return String(value ?? '')
    .replace(/[xX*]/g, '×')
    .replace(/\s+/g, '')
    .trim();
}

function formatMarksText(value, fmt = formatNumber) {
  return normalizeMarksText(value).replace(/\d+/g, (digits) =>
    fmt(Number(digits))
  );
}

function autoCategoryMarksLabel({ count, each, total, style, fmt }) {
  if (style === 'formula' && count > 0 && each != null) {
    return `${fmt(count)}×${fmt(each)}=${fmt(total)}`;
  }
  return fmt(total);
}

/** Small inline input used to override the marks shown for a category. */
function MarksEditor({ value, autoLabel, onChange, className, label, fmt }) {
  const current = value == null ? autoLabel ?? '' : String(value);
  const [draft, setDraft] = useState(current);

  useEffect(() => {
    setDraft(value == null ? autoLabel ?? '' : String(value));
  }, [value, autoLabel]);

  const commit = () => {
    const raw = normalizeMarksText(draft);
    if (!raw) {
      if (value != null) onChange?.(null);
      setDraft(autoLabel ?? '');
      return;
    }
    if (formatMarksText(raw, fmt) === autoLabel) {
      if (value != null) onChange?.(null);
      setDraft(autoLabel ?? '');
      return;
    }
    setDraft(raw);
    if (raw !== value) onChange?.(raw);
  };

  return (
    <input
      type="text"
      aria-label={label}
      title={label}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === 'Escape') {
          setDraft(value == null ? autoLabel ?? '' : String(value));
          e.currentTarget.blur();
        }
      }}
      className={cn(
        'rounded border border-indigo-200 bg-white px-1 py-0.5 text-center text-[12px] font-semibold text-slate-700 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100',
        className
      )}
    />
  );
}

/** Small inline input used to override a question or category serial number. */
function SerialEditor({ value, onChange, className, label }) {
  const [draft, setDraft] = useState(value == null ? '' : String(value));

  useEffect(() => {
    setDraft(value == null ? '' : String(value));
  }, [value]);

  const commit = () => {
    const text = draft.trim();
    if (!text) {
      if (positiveSerial(value) != null) onChange?.(null);
      return;
    }
    const parsed = positiveSerial(text) ?? 1;
    setDraft(String(parsed));
    if (parsed !== positiveSerial(value)) onChange?.(parsed);
  };

  return (
    <input
      type="number"
      min="1"
      step="1"
      aria-label={label}
      title={label}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === 'Escape') {
          setDraft(value == null ? '' : String(value));
          e.currentTarget.blur();
        }
      }}
      className={cn(
        'rounded border border-indigo-200 bg-white px-1 py-0.5 text-center text-[12px] font-semibold text-slate-700 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100',
        className
      )}
    />
  );
}

/**
 * Keeps derived paper data consistent after editing: question numbers, the answer
 * key and the totals all follow the questions.
 */
function withTotals(paper) {
  const questions = (paper.questions || []).map((q, index) => ({
    ...q,
    number: positiveSerial(q.serial) ?? index + 1,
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
  ordered.forEach((group, groupIndex) => {
    const categoryOverride = group.items.reduce(
      (found, entry) => found ?? positiveSerial(entry.q.category_serial),
      null
    );
    const categoryNumber = categoryOverride ?? groupIndex + 1;
    const categoryMarksOverride = group.items.reduce((found, entry) => {
      if (found != null) return found;
      const value = textOr(entry.q.category_marks);
      return value || null;
    }, null);
    const marksValues = group.items.map((entry) => Number(entry.q.marks) || 0);
    const categoryMarkTotal = marksValues.reduce((sum, value) => sum + value, 0);
    const categoryMarkEach =
      marksValues.length > 0 &&
      marksValues.every((value) => value === marksValues[0])
        ? marksValues[0]
        : null;
    let groupNumber = 1;
    group.items.forEach((entry, index) => {
      const serial = positiveSerial(entry.q.serial);
      out.push({
        q: {
          ...entry.q,
          number: serial ?? (restartNumberingPerCategory ? groupNumber : number),
        },
        sourceIndex: entry.sourceIndex,
        groupStart: index === 0,
        categoryNumber,
        categoryMarks: categoryMarksOverride,
        categoryMarkCount: marksValues.length,
        categoryMarkEach,
        categoryMarkTotal,
      });
      number += 1;
      groupNumber += 1;
    });
  });
  return out;
}

function plainQuestionItems(questions) {
  let number = 1;
  return questions.map((q, sourceIndex) => {
    const serial = positiveSerial(q.serial);
    const item = {
      q: { ...q, number: serial ?? number },
      sourceIndex,
      groupStart: false,
      categoryNumber: null,
      categoryMarks: null,
      categoryMarkCount: 0,
      categoryMarkEach: null,
      categoryMarkTotal: 0,
    };
    number += 1;
    return item;
  });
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

function CategoryHeader({
  q,
  layout,
  texts,
  editing = false,
  onDescription,
  number,
  onNumber,
  categoryMarks,
  categoryMarkCount,
  categoryMarkEach,
  categoryMarkTotal,
  onMarks,
  onToggleNumber,
  onToggleTitle,
  onToggleDescription,
  onToggleMarks,
  onResetVisibility,
}) {
  const { questionPt } = paperFontSizes(layout);
  const fmt = (value) => formatNumber(value, layout.numberFormat);
  const title = textOr(q.type);
  const customDescription = q.type_description;
  const hint =
    customDescription === undefined || customDescription === null
      ? categoryHint(q.kind, texts)
      : textOr(customDescription);
  const serial = fmt(number ?? 1);
  const numberOverride = boolOrNull(q.show_category_number);
  const titleOverride = boolOrNull(q.show_category_title);
  const descriptionOverride = boolOrNull(q.show_category_description);
  const marksOverride = boolOrNull(q.show_category_marks);
  const showNumber = resolveVisibility(numberOverride, layout.showCategoryTitle !== false);
  const showTitle = resolveVisibility(titleOverride, layout.showCategoryTitle !== false);
  const showDescription = resolveVisibility(descriptionOverride, layout.showCategoryDescription !== false);
  const showMarks = resolveVisibility(marksOverride, layout.showCategoryMarks !== false);
  const autoMarksLabel = autoCategoryMarksLabel({
    count: categoryMarkCount ?? 0,
    each: categoryMarkEach,
    total: categoryMarkTotal ?? 0,
    style: layout.categoryMarksStyle,
    fmt,
  });
  const marksLabel = categoryMarks
    ? formatMarksText(categoryMarks, fmt)
    : autoMarksLabel;

  const hasHeading = showTitle || showMarks;
  const hasDescription = showDescription && (editing || !!hint);
  if (!editing && !hasHeading && !hasDescription) return null;

  return (
    <div className="mb-2 pb-1.5 pt-0.5">
      {editing && (
        <div className="mb-1 flex flex-wrap items-center gap-1 print:hidden">
          <span className="text-[10px] font-medium text-slate-400">দেখান:</span>
          <button type="button" onClick={() => onToggleNumber?.(!showNumber)} className={cn('rounded border px-1.5 py-0.5 text-[10px] font-medium', showNumber ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-400 line-through')}>ক্রমিক</button>
          <button type="button" onClick={() => onToggleTitle?.(!showTitle)} className={cn('rounded border px-1.5 py-0.5 text-[10px] font-medium', showTitle ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-400 line-through')}>নাম</button>
          <button type="button" onClick={() => onToggleDescription?.(!showDescription)} className={cn('rounded border px-1.5 py-0.5 text-[10px] font-medium', showDescription ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-400 line-through')}>নির্দেশনা</button>
          <button type="button" onClick={() => onToggleMarks?.(!showMarks)} className={cn('rounded border px-1.5 py-0.5 text-[10px] font-medium', showMarks ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-400 line-through')}>নম্বর</button>
          {(numberOverride !== null || titleOverride !== null || descriptionOverride !== null || marksOverride !== null) && (
            <button type="button" onClick={() => onResetVisibility?.()} className="ml-1 text-[10px] text-slate-500 underline hover:text-slate-700" title="গ্লোবাল সেটিং অনুসরণ করবে">স্বয়ংক্রিয়</button>
          )}
        </div>
      )}
      {hasHeading && (
        <div className="flex items-start justify-between gap-3">
          {showTitle ? (
            <h4
              className="flex min-w-0 flex-1 items-baseline gap-1 font-bold leading-snug text-slate-900"
              style={{ fontSize: `${Math.round((questionPt + 0.5) * 10) / 10}pt` }}
            >
              {showNumber && (editing ? (
                <SerialEditor
                  value={number ?? 1}
                  onChange={onNumber}
                  label="বিভাগের ক্রমিক নম্বর"
                  className="w-11 shrink-0 text-[11px]"
                />
              ) : (
                <span className="shrink-0">{serial}.</span>
              ))}
              {title && <span className="min-w-0">{title}</span>}
            </h4>
          ) : (
            <span className="flex-1" />
          )}
          {showMarks &&
            (editing ? (
              <MarksEditor
                value={categoryMarks}
                autoLabel={autoMarksLabel}
                fmt={fmt}
                onChange={onMarks}
                label="বিভাগের নম্বর"
                className="mt-0.5 w-24 shrink-0 text-[11px]"
              />
            ) : (
              <span
                className="mt-0.5 shrink-0 self-start whitespace-nowrap px-0.5 font-semibold leading-none text-slate-600"
                style={{ fontSize: `${Math.round(questionPt * 0.86 * 10) / 10}pt` }}
                title={texts.marks}
                aria-label={`${texts.marks} ${marksLabel}`}
              >
                {marksLabel}
              </span>
            ))}
        </div>
      )}
      {showDescription &&
        (editing ? (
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
        ))}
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
  const { headerPt, institutePt } = paperFontSizes(layout);
  const texts = paperTexts(layout.paperLang);

  return (
    <div className="border-b border-slate-400 pb-3 text-center">
      {h.institute &&
        (editing ? (
          <input
            className={cn(EDIT_INPUT, 'text-center text-xl font-bold')}
            style={{ fontSize: `${institutePt}pt` }}
            value={inst.name || ''}
            onChange={(e) => onInstitute({ name: e.target.value })}
            placeholder="প্রতিষ্ঠানের নাম"
          />
        ) : values.institute ? (
          <h2
            className="text-xl font-bold tracking-tight text-slate-900"
            style={{ fontSize: `${institutePt}pt` }}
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
  onSerial,
  onEdit,
  onRemove,
  onToggleMarks,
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
  const marksOverride = boolOrNull(q.show_marks);
  const showMarks = resolveVisibility(marksOverride, !!layout.showQuestionMarks);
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
      {editing ? (
        <SerialEditor
          value={q.number ?? index + 1}
          onChange={onSerial}
          label="প্রশ্নের ক্রমিক নম্বর"
          className="mt-0.5 h-6 w-11 shrink-0"
        />
      ) : (
        <QuestionMarker
          marker={questionMarker(
            q.number ?? index + 1,
            questionMarkerStyleForCategory(layout, q),
            layout.numberFormat
          )}
        />
      )}
      <div
        className={cn('min-w-0', stretch ? 'flex-1' : 'max-w-full')}
        style={{ textAlign: questionTextAlign }}
      >
        {editing && (
          <div className="mb-1 flex flex-wrap items-center justify-end gap-1 print:hidden">
            <button
              type="button"
              onClick={() => onToggleMarks?.(!showMarks)}
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium',
                showMarks
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-400 line-through'
              )}
              title={showMarks ? 'এই প্রশ্নের নম্বর লুকান' : 'এই প্রশ্নের নম্বর দেখান'}
            >
              নম্বর
            </button>
            {marksOverride !== null && (
              <button
                type="button"
                onClick={() => onToggleMarks?.(null)}
                className="text-[10px] text-slate-500 underline hover:text-slate-700"
                title="গ্লোবাল সেটিং অনুসরণ করবে"
              >
                স্বয়ংক্রিয়
              </button>
            )}
            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-1 text-[10px] font-medium text-indigo-700 hover:bg-indigo-50"
              >
                <Icon name="pencil" className="h-3.5 w-3.5" />
                সম্পাদনা
              </button>
            )}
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
        )}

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
      </div>
      {showMarks && (
        <span
          className="shrink-0 self-start whitespace-nowrap px-0.5 font-semibold leading-none text-slate-600"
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

function MarginGuides({ dims, margin, bodyMarginX, bodyMarginY, onChange }) {
  const [dragging, setDragging] = useState(false);
  const startRef = useRef(null);

  if (!onChange) return null;

  const begin = (kind, side) => (event) => {
    if (event.button != null && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const page = event.currentTarget.closest('[data-paper-page]');
    if (!page) return;
    const rect = page.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const mmPerPxX = dims.width / rect.width;
    const mmPerPxY = dims.height / rect.height;
    startRef.current = {
      kind,
      side,
      startX: event.clientX,
      startY: event.clientY,
      margin,
      bodyMarginX,
      bodyMarginY,
      mmPerPxX,
      mmPerPxY,
    };
    setDragging(true);

    const move = (ev) => {
      const start = startRef.current;
      if (!start) return;
      if (start.kind === 'page') {
        const forward = (ev.clientX - start.startX) * start.mmPerPxX;
        const delta = start.side === 'left' ? forward : -forward;
        onChange({ margin: clampMm(start.margin + delta) });
      } else if (start.side === 'left' || start.side === 'right') {
        const forward = (ev.clientX - start.startX) * start.mmPerPxX;
        const delta = start.side === 'left' ? forward : -forward;
        onChange({ bodyMarginX: clampMm(start.bodyMarginX + delta), bodyMargin: clampMm(start.bodyMarginX + delta) });
      } else {
        const forward = (ev.clientY - start.startY) * start.mmPerPxY;
        const delta = start.side === 'top' ? forward : -forward;
        onChange({ bodyMarginY: clampMm(start.bodyMarginY + delta) });
      }
    };
    const finish = () => {
      startRef.current = null;
      setDragging(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  const bodyOffsetX = margin + bodyMarginX;
  const bodyOffsetY = margin + bodyMarginY;
  const handleClass =
    'pointer-events-auto absolute h-20 w-5 touch-none cursor-ew-resize rounded-full border border-white/80 bg-white/90 shadow-sm transition hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300';
  const bodyHandleClass =
    'pointer-events-auto absolute bottom-2 h-20 w-5 touch-none cursor-ew-resize rounded-full border border-white/80 bg-white/90 shadow-sm transition hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300';
  const vHandleClass =
    'pointer-events-auto absolute w-20 h-5 touch-none cursor-ns-resize rounded-full border border-white/80 bg-white/90 shadow-sm transition hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300';
  const grip = (
    <span className="mx-auto flex h-full w-full flex-col items-center justify-center gap-0.5">
      <span className="h-0.5 w-2 rounded-full bg-slate-400" />
      <span className="h-0.5 w-2 rounded-full bg-slate-400" />
      <span className="h-0.5 w-2 rounded-full bg-slate-400" />
    </span>
  );
  const gripH = (
    <span className="mx-auto flex h-full w-full items-center justify-center gap-0.5">
      <span className="h-2 w-0.5 rounded-full bg-slate-400" />
      <span className="h-2 w-0.5 rounded-full bg-slate-400" />
      <span className="h-2 w-0.5 rounded-full bg-slate-400" />
    </span>
  );

  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-0 z-20 print:hidden',
        dragging && 'select-none'
      )}
    >
      <div className="absolute inset-y-0 border-l border-dashed border-indigo-400/70" style={{ left: `${margin}mm` }} />
      <div className="absolute inset-y-0 border-r border-dashed border-indigo-400/70" style={{ right: `${margin}mm` }} />
      <div className="absolute inset-y-0 border-l border-dashed border-emerald-400/80" style={{ left: `${bodyOffsetX}mm` }} />
      <div className="absolute inset-y-0 border-r border-dashed border-emerald-400/80" style={{ right: `${bodyOffsetX}mm` }} />
      <div className="absolute inset-x-0 border-t border-dashed border-emerald-400/80" style={{ top: `${bodyOffsetY}mm` }} />
      <div className="absolute inset-x-0 border-b border-dashed border-emerald-400/80" style={{ bottom: `${bodyOffsetY}mm` }} />

      <button type="button" aria-label="পৃষ্ঠার বাম মার্জিন টেনে বদলান" title="পৃষ্ঠার মার্জিন" onPointerDown={begin('page', 'left')} className={cn(handleClass, 'top-2 -translate-x-1/2')} style={{ left: `${margin}mm` }}>{grip}</button>
      <button type="button" aria-label="পৃষ্ঠার ডান মার্জিন টেনে বদলান" title="পৃষ্ঠার মার্জিন" onPointerDown={begin('page', 'right')} className={cn(handleClass, 'top-2 translate-x-1/2')} style={{ right: `${margin}mm` }}>{grip}</button>
      <button type="button" aria-label="মূল অংশের বাম মার্জিন টেনে বদলান" title="মূল অংশের অনুভূমিক মার্জিন" onPointerDown={begin('body', 'left')} className={cn(bodyHandleClass, '-translate-x-1/2')} style={{ left: `${bodyOffsetX}mm` }}>{grip}</button>
      <button type="button" aria-label="মূল অংশের ডান মার্জিন টেনে বদলান" title="মূল অংশের অনুভূমিক মার্জিন" onPointerDown={begin('body', 'right')} className={cn(bodyHandleClass, 'translate-x-1/2')} style={{ right: `${bodyOffsetX}mm` }}>{grip}</button>
      <button type="button" aria-label="মূল অংশের উপরের মার্জিন টেনে বদলান" title="মূল অংশের উল্লম্ব মার্জিন" onPointerDown={begin('body', 'top')} className={cn(vHandleClass, 'left-2 -translate-y-1/2')} style={{ top: `${bodyOffsetY}mm` }}>{gripH}</button>
      <button type="button" aria-label="মূল অংশের নিচের মার্জিন টেনে বদলান" title="মূল অংশের উল্লম্ব মার্জিন" onPointerDown={begin('body', 'bottom')} className={cn(vHandleClass, 'left-2 translate-y-1/2')} style={{ bottom: `${bodyOffsetY}mm` }}>{gripH}</button>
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
  onLayoutChange,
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
  const [questionEditor, setQuestionEditor] = useState(null);

  useEffect(() => {
    setPaper(initialPaper);
    latestRef.current = initialPaper;
    dirtyRef.current = false;
    editedFieldsRef.current = new Map();
    editedTypesRef.current = new Map();
    setSaveState('idle');
    setQuestionEditor(null);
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
            'serial',
            'category_serial',
            'category_marks',
            'show_marks',
            'show_category_number',
            'show_category_title',
            'show_category_description',
            'show_category_marks',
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

  const patchCategoryNumber = (q, value) =>
    patch((prev) => {
      const key = categoryKey(q);
      return {
        ...prev,
        questions: (prev.questions || []).map((question) =>
          categoryKey(question) === key
            ? { ...question, category_serial: value }
            : question
        ),
      };
    });

  const patchCategoryMarks = (q, value) =>
    patch((prev) => {
      const key = categoryKey(q);
      return {
        ...prev,
        questions: (prev.questions || []).map((question) =>
          categoryKey(question) === key
            ? { ...question, category_marks: value }
            : question
        ),
      };
    });

  const patchCategoryField = (q, field, value) =>
    patch((prev) => {
      const key = categoryKey(q);
      return {
        ...prev,
        questions: (prev.questions || []).map((question) =>
          categoryKey(question) === key ? { ...question, [field]: value } : question
        ),
      };
    });

  const patchCategoryFields = (q, fields) =>
    patch((prev) => {
      const key = categoryKey(q);
      return {
        ...prev,
        questions: (prev.questions || []).map((question) =>
          categoryKey(question) === key ? { ...question, ...fields } : question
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
  const margin =
    l.margin === '' || l.margin == null
      ? DEFAULT_LAYOUT.margin
      : clampMm(l.margin);
  const contentWidth = Math.max(20, dims.width - margin * 2);
  const bodyMargins = paperBodyMargins(l);
  const bodyMarginX = Math.min(
    bodyMargins.x,
    Math.max(0, (contentWidth - 20) / 2)
  );
  const bodyMarginY = Math.min(
    bodyMargins.y,
    Math.max(0, (dims.height - margin * 2 - 30) / 2)
  );
  // Backward-compatible alias (horizontal) used by older layout math.
  const bodyMargin = bodyMarginX;
  const bodyWidth = Math.max(10, contentWidth - bodyMarginX * 2);
  const twoCols = l.columns === 2;
  const colWidth = twoCols ? (bodyWidth - COLUMN_GAP_MM) / 2 : bodyWidth;
  const copyWidth = (contentWidth - COPY_GAP_MM) / 2;
  const copyBodyWidth = Math.max(10, copyWidth - bodyMarginX * 2);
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
      const contentHeight =
        (dims.height - margin * 2 - bodyMarginY * 2) * MM_TO_PX - PAGE_SLACK_PX;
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
    bodyMarginX,
    bodyMarginY,
    bodyWidth,
    twoCols,
    headerShown,
    answerShown,
    editing,
    twoUpCandidate,
    copyWidth,
    copyBodyWidth,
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
    onSerial: (value) => patchQuestion(item.sourceIndex, { serial: value }),
    onEdit: () =>
      setQuestionEditor({
        sourceIndex: item.sourceIndex,
        number: item.q.number,
      }),
    onRemove: () => removeQuestion(item.sourceIndex),
    onToggleMarks: (value) =>
      patchQuestion(item.sourceIndex, { show_marks: value }),
  });
  const copyQuestionProps = (item, index) => ({
    ...questionProps(item, index),
    narrow: true,
  });
  const renderCategoryHeader = (item) => (
    <CategoryHeader
      q={item.q}
      layout={l}
      texts={texts}
      editing={editing}
      number={item.categoryNumber}
      onNumber={(value) => patchCategoryNumber(item.q, value)}
      categoryMarks={item.categoryMarks}
      categoryMarkCount={item.categoryMarkCount}
      categoryMarkEach={item.categoryMarkEach}
      categoryMarkTotal={item.categoryMarkTotal}
      onMarks={(value) => patchCategoryMarks(item.q, value)}
      onDescription={(value) => patchCategoryDescription(item.q, value)}
      onToggleNumber={(value) => patchCategoryField(item.q, 'show_category_number', value)}
      onToggleTitle={(value) => patchCategoryField(item.q, 'show_category_title', value)}
      onToggleDescription={(value) => patchCategoryField(item.q, 'show_category_description', value)}
      onToggleMarks={(value) => patchCategoryField(item.q, 'show_category_marks', value)}
      onResetVisibility={() =>
        patchCategoryFields(item.q, {
          show_category_number: null,
          show_category_title: null,
          show_category_description: null,
          show_category_marks: null,
        })
      }
    />
  );
  const renderPaperItem = (item, index, props, keyPrefix) => (
    <div key={`${keyPrefix}-${item.q.id ?? index}`} style={questionGapStyle}>
      {item.groupStart && renderCategoryHeader(item)}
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
              {item.groupStart && renderCategoryHeader(item)}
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
                style={{ width: `${copyBodyWidth}mm`, ...questionGapStyle }}
              >
                {item.groupStart && renderCategoryHeader(item)}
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
          প্রিভিউতে সরাসরি সম্পাদনা করুন — প্রতিটি প্রশ্নের “সম্পাদনা” চাপলে
          পপ-আপে বিস্তারিত বদলানো যাবে, আর ক্রমিক নম্বর ইনলাইনেই লেখা যাবে।
          পরিবর্তনগুলো স্বয়ংক্রিয়ভাবে সংরক্ষিত হয়। “প্রশ্নব্যাংকেও হালনাগাদ করুন”
          চালু থাকলে সম্পাদিত প্রশ্ন মূল প্রশ্নব্যাংকেও সংরক্ষিত হবে; বন্ধ থাকলে
          শুধু এই প্রশ্নপত্রে পরিবর্তন থাকবে।
        </p>
      )}

      <div className="overflow-x-auto pb-2 print:overflow-visible print:pb-0">
        <div className="space-y-6 print:space-y-0">
          {pages.map((page, pageIndex) => (
            <section
              key={pageIndex}
              data-paper-page
              className={cn(
                'paper-sheet paper-page relative mx-auto overflow-hidden bg-white text-slate-900 shadow-xl ring-1 ring-slate-200 print:mx-0 print:shadow-none print:ring-0',
                pageIndex < pages.length - 1 && 'break-after-page'
              )}
              style={{
                width: `${dims.width}mm`,
                height: `${dims.height}mm`,
              }}
            >
              <PageWatermark
                watermark={l.watermark}
                logo={watermarkLogo}
                image={watermarkImage}
              />

              <div
                className="relative z-10 flex h-full min-h-0 flex-col"
                style={{ padding: `${margin}mm` }}
              >
                {twoUpView ? (
                  <div
                    className="relative flex min-h-0 flex-1"
                    style={{ columnGap: `${COPY_GAP_MM}mm` }}
                  >
                    {[0, 1].map((copyIndex) => (
                      <div
                        key={copyIndex}
                        className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
                      >
                        {page.header && (
                          <div className="relative z-10 shrink-0 pb-4">
                            <PaperHeader {...headerProps} />
                          </div>
                        )}

                        <div
                          className="relative z-10 min-h-0 flex-1"
                          style={{ padding: `${bodyMarginY}mm ${bodyMarginX}mm` }}
                        >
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
                    {page.header && (
                      <div className="relative z-10 shrink-0 pb-4">
                        <PaperHeader {...headerProps} />
                      </div>
                    )}

                    {page.answerKey ? (
                      <div
                        className="relative z-10 min-h-0 flex-1"
                        style={{ padding: `${bodyMarginY}mm ${bodyMarginX}mm` }}
                      >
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
                          padding: `${bodyMarginY}mm ${bodyMarginX}mm`,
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
                      <div
                        className="relative z-10 min-h-0 flex-1"
                        style={{ padding: `${bodyMarginY}mm ${bodyMarginX}mm` }}
                      >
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
              </div>

              {l.showMarginGuides !== false && onLayoutChange && (
                <MarginGuides
                  dims={dims}
                  margin={margin}
                  bodyMarginX={bodyMarginX}
                  bodyMarginY={bodyMarginY}
                  onChange={onLayoutChange}
                />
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

      {questionEditor &&
        (() => {
          const question = (paper.questions || [])[questionEditor.sourceIndex];
          if (!question) return null;
          return (
            <PaperQuestionEditor
              key={`${questionEditor.sourceIndex}-${questionEditor.number}`}
              question={question}
              number={questionEditor.number}
              layout={l}
              onClose={() => setQuestionEditor(null)}
              onSave={(changes) => {
                patchQuestion(questionEditor.sourceIndex, changes);
                setQuestionEditor(null);
              }}
            />
          );
        })()}
    </div>
  );
}
