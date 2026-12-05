import { useRef, useState } from 'react';
import { useToast } from '../../context/ToastContext.jsx';
import { DIFFICULTIES, KIND_LABEL, LANG_LABEL } from '../../lib/constants.js';
import { ALIGN_OPTIONS, optionMarker } from '../../lib/paperLayout.js';
import { bnNum, cn, dirOf } from '../../lib/utils.js';
import { Icon } from '../Icon.jsx';
import { MarkdownEditor } from '../markdown/MarkdownEditor.jsx';
import { Button, Field, Input, Modal, Select } from '../ui/index.js';

const MAX_IMAGE = 5 * 1024 * 1024;
const DEFAULT_QUESTION_PT = 10;

const clampPt = (value) =>
  Math.min(48, Math.max(4, Math.round((Number(value) || 4) * 10) / 10));

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

function optionsOf(question) {
  const source = Array.isArray(question?.options) ? question.options.slice(0, 4) : [];
  while (source.length < 4) source.push('');
  return source;
}

function draftFrom(question) {
  const kind = question?.kind || 'text';
  return {
    text: question?.text || '',
    math: question?.math || '',
    options: optionsOf(question),
    correct_option: question?.correct_option ?? 1,
    answer:
      kind === 'true_false'
        ? String(question?.answer) === 'false'
          ? 'false'
          : 'true'
        : question?.answer ?? '',
    description: question?.description ?? '',
    marks: question?.marks ?? 1,
    difficulty: question?.difficulty || 'medium',
    lang: question?.lang || 'bn',
    font_pt: Number(question?.font_pt) || 0,
    align: question?.align || '',
    answer_align: question?.answer_align || '',
    description_align: question?.description_align || '',
    serial: question?.serial ?? '',
    image_url: question?.image_url || null,
    answer_image_url: question?.answer_image_url || null,
  };
}

function AlignButtons({ value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
      {ALIGN_OPTIONS.map((option) => {
        const active = (value || '') === option.value;
        return (
          <button
            key={option.value || 'auto'}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'rounded-md px-2 py-1 text-[11px] font-medium transition',
              active
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function ImageField({ label, previewSrc, alt, emptyLabel, inputRef, onPick, onClear }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </p>
      {previewSrc ? (
        <div className="relative inline-block">
          <img
            src={previewSrc}
            alt={alt}
            className="max-h-44 rounded-lg object-contain"
          />
          <button
            type="button"
            onClick={onClear}
            className="absolute -right-2 -top-2 grid h-7 w-7 place-items-center rounded-full bg-rose-600 text-white shadow-sm hover:bg-rose-700"
            aria-label="ছবি সরান"
          >
            <Icon name="x" className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex w-full items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-200 bg-slate-50/50 px-4 py-6 text-sm text-slate-500 transition hover:border-indigo-300 hover:text-indigo-600"
        >
          <Icon name="upload" className="h-4 w-4" />
          {emptyLabel}
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onPick(file);
        }}
      />
      {previewSrc && (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-2 text-xs font-medium text-indigo-600 hover:underline"
        >
          ছবি বদলান
        </button>
      )}
    </div>
  );
}

export function PaperQuestionEditor({
  question,
  number,
  layout,
  onClose,
  onSave,
}) {
  const toast = useToast();
  const [form, setForm] = useState(() => draftFrom(question));
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);
  const answerFileRef = useRef(null);

  const dir = question?.dir || dirOf(form.lang);
  const kind = question?.kind || 'text';
  const previewSrc = form.image_url || null;
  const answerPreviewSrc = form.answer_image_url || null;

  const pickImage = async (file, key) => {
    if (!file) return;
    if (file.size > MAX_IMAGE) {
      toast.error('ছবিটি ৫ মেগাবাইট বা তার কম হতে হবে');
      return;
    }
    try {
      const image_url = await readAsDataUrl(file);
      setForm((current) => ({ ...current, [key]: image_url }));
    } catch {
      toast.error('ছবি পড়া যায়নি');
    }
  };

  const validate = () => {
    const hasContent =
      form.text.trim() || form.math.trim() || form.image_url;
    if (!hasContent) {
      toast.error('প্রশ্নের লেখা, গণিত বা একটি ছবি যোগ করুন');
      return false;
    }
    if (kind === 'mcq') {
      if (form.options.some((option) => !String(option).trim())) {
        toast.error('চারটি বিকল্পই আবশ্যক');
        return false;
      }
      if (![1, 2, 3, 4].includes(Number(form.correct_option))) {
        toast.error('সঠিক বিকল্পটি বাছুন (১–৪)');
        return false;
      }
    }
    return true;
  };

  const submit = () => {
    if (saving || !validate()) return;
    setSaving(true);
    const marks = Number(form.marks);
    const changes = {
      text: form.text,
      math: form.math,
      description: form.description ?? '',
      marks: Number.isFinite(marks) && marks >= 0 ? marks : 0,
      difficulty: form.difficulty,
      lang: form.lang,
      font_pt: Number(form.font_pt) || 0,
      align: form.align || '',
      answer_align: form.answer_align || '',
      description_align: form.description_align || '',
      serial: form.serial === '' ? null : Math.max(1, Math.floor(Number(form.serial) || 1)),
      image_url: form.image_url || null,
      answer_image_url: form.answer_image_url || null,
    };
    if (kind === 'mcq') {
      changes.options = form.options;
      changes.correct_option = Number(form.correct_option);
    } else if (kind === 'true_false') {
      changes.answer = form.answer;
    } else {
      changes.answer = form.answer;
    }
    onSave?.(changes);
  };

  const set = (key) => (e) =>
    setForm((current) => ({ ...current, [key]: e?.target ? e.target.value : e }));

  return (
    <Modal
      open
      onClose={() => !saving && onClose?.()}
      title="প্রশ্ন সম্পাদনা"
      description={`${question?.type || 'প্রশ্ন'} · ${
        KIND_LABEL[kind] || kind
      } · ক্রমিক ${bnNum(number ?? '')}`}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            বাতিল
          </Button>
          <Button icon="save" onClick={submit} loading={saving}>
            পরিবর্তন সংরক্ষণ করুন
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label="ক্রমিক নম্বর"
            hint="খালি রাখলে স্বয়ংক্রিয় নম্বর ব্যবহার হবে"
          >
            <Input
              type="number"
              min="1"
              step="1"
              value={form.serial}
              onChange={set('serial')}
              placeholder={String(number ?? '')}
            />
          </Field>
          <Field label="প্রশ্নের ধরন">
            <Input
              value={`${question?.type || ''} (${
                KIND_LABEL[kind] || kind
              })`}
              readOnly
              className="bg-slate-50 text-slate-500"
            />
          </Field>
          <Field label="নম্বর">
            <Input
              type="number"
              min="0"
              step="0.5"
              value={form.marks}
              onChange={set('marks')}
            />
          </Field>
        </div>

        <Field
          label="প্রশ্নের লেখা"
          hint="মার্কডাউন সমর্থিত — $x^2$ এর মতো এক লাইনের গণিত ক্যাটেক দিয়ে রেন্ডার হয়"
        >
          <MarkdownEditor
            rows={4}
            value={form.text}
            onChange={(value) => setForm((current) => ({ ...current, text: value }))}
            dir={dir}
            align={form.align}
            placeholder="প্রশ্নের লেখা"
          />
        </Field>

        <Field label="গণিত · LaTeX" hint="ঐচ্ছিক — ডিসপ্লে সমীকরণ হিসেবে দেখাবে">
          <Input
            dir="ltr"
            value={form.math}
            onChange={set('math')}
            placeholder="যেমন: x^2-5x+6=0"
          />
        </Field>

        <ImageField
          label="প্রশ্নের চিত্র"
          previewSrc={previewSrc}
          alt="প্রশ্নের চিত্রের পূর্বরূপ"
          emptyLabel="প্রশ্নের চিত্র সংযুক্ত করতে ক্লিক করুন"
          inputRef={fileRef}
          onPick={(file) => pickImage(file, 'image_url')}
          onClear={() => setForm((current) => ({ ...current, image_url: null }))}
        />

        {kind === 'mcq' && (
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-indigo-700">
              বিকল্প · সঠিকটি বাছুন
            </p>
            <div className="space-y-2">
              {form.options.map((option, index) => {
                const value = index + 1;
                const checked = Number(form.correct_option) === value;
                return (
                  <label
                    key={index}
                    className={cn(
                      'flex items-center gap-2 rounded-lg border bg-white px-3 py-1.5 transition',
                      checked
                        ? 'border-emerald-300 ring-2 ring-emerald-100'
                        : 'border-slate-200'
                    )}
                  >
                    <input
                      type="radio"
                      checked={checked}
                      onChange={() =>
                        setForm((current) => ({
                          ...current,
                          correct_option: value,
                        }))
                      }
                      className="h-4 w-4 accent-emerald-600"
                    />
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-slate-100 text-xs font-semibold text-slate-600">
                      {
                        optionMarker(index, layout?.markerStyle, layout?.numberFormat)
                          .label
                      }
                    </span>
                    <Input
                      dir={dir}
                      value={option}
                      onChange={(e) =>
                        setForm((current) => {
                          const options = current.options.slice();
                          options[index] = e.target.value;
                          return { ...current, options };
                        })
                      }
                      placeholder={`বিকল্প ${index + 1}`}
                      className="border-0 bg-transparent shadow-none focus:ring-0"
                    />
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {kind === 'true_false' && (
          <Field label="সঠিক উত্তর">
            <div className="flex gap-2">
              {['true', 'false'].map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() =>
                    setForm((current) => ({ ...current, answer: value }))
                  }
                  className={cn(
                    'flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition',
                    form.answer === value
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 ring-2 ring-emerald-100'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  )}
                >
                  {value === 'true' ? 'সত্য' : 'মিথ্যা'}
                </button>
              ))}
            </div>
          </Field>
        )}

        {kind === 'text' && (
          <Field label="আদর্শ উত্তর" hint="মার্কডাউন ও গণিত সমর্থিত">
            <MarkdownEditor
              rows={3}
              value={form.answer}
              onChange={(value) =>
                setForm((current) => ({ ...current, answer: value }))
              }
              dir={dir}
              align={form.answer_align || form.align}
              placeholder="ঐচ্ছিক আদর্শ উত্তর"
            />
          </Field>
        )}

        <ImageField
          label="উত্তরের চিত্র"
          previewSrc={answerPreviewSrc}
          alt="উত্তরের চিত্রের পূর্বরূপ"
          emptyLabel="উত্তরের চিত্র সংযুক্ত করতে ক্লিক করুন"
          inputRef={answerFileRef}
          onPick={(file) => pickImage(file, 'answer_image_url')}
          onClear={() =>
            setForm((current) => ({ ...current, answer_image_url: null }))
          }
        />

        <Field label="ব্যাখ্যা / সমাধান" hint="মার্কডাউন ও গণিত সমর্থিত">
          <MarkdownEditor
            rows={3}
            value={form.description}
            onChange={(value) =>
              setForm((current) => ({ ...current, description: value }))
            }
            dir={dir}
            align={form.description_align || form.align}
            placeholder="ঐচ্ছিক সমাধান বা ব্যাখ্যা"
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="কঠিনতা">
            <Select value={form.difficulty} onChange={set('difficulty')}>
              {DIFFICULTIES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="ভাষা">
            <Select value={form.lang} onChange={set('lang')}>
              {form.lang && !LANG_LABEL[form.lang] && (
                <option value={form.lang}>{form.lang}</option>
              )}
              {Object.entries(LANG_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="space-y-4">
          <Field
            label="লেখার আকার (pt)"
            hint={
              Number(form.font_pt) > 0
                ? `এই প্রশ্নের লেখা ${bnNum(Number(form.font_pt))} pt`
                : 'স্বয়ংক্রিয় — প্রশ্নপত্রের সাধারণ আকার ব্যবহার হবে'
            }
          >
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  setForm((current) => {
                    const base =
                      Number(current.font_pt) > 0
                        ? Number(current.font_pt)
                        : DEFAULT_QUESTION_PT;
                    return { ...current, font_pt: clampPt(base - 0.5) };
                  })
                }
                aria-label="লেখার আকার কমান"
              >
                −
              </Button>
              <span className="min-w-[4.5rem] text-center text-sm font-semibold text-slate-700">
                {Number(form.font_pt) > 0
                  ? `${bnNum(Number(form.font_pt))} pt`
                  : 'স্বয়ংক্রিয়'}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  setForm((current) => {
                    const base =
                      Number(current.font_pt) > 0
                        ? Number(current.font_pt)
                        : DEFAULT_QUESTION_PT;
                    return { ...current, font_pt: clampPt(base + 0.5) };
                  })
                }
                aria-label="লেখার আকার বাড়ান"
              >
                +
              </Button>
              {Number(form.font_pt) > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setForm((current) => ({ ...current, font_pt: 0 }))
                  }
                >
                  অটো
                </Button>
              )}
            </div>
          </Field>
          <Field label="সারিবদ্ধতা" hint="প্রশ্ন, উত্তর ও সমাধান আলাদাভাবে সাজান">
            <div className="space-y-2">
              {[
                ['প্রশ্নের লেখা', 'align'],
                ['আদর্শ উত্তর', 'answer_align'],
                ['ব্যাখ্যা / সমাধান', 'description_align'],
              ].map(([label, key]) => (
                <div
                  key={key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  <span className="text-xs font-semibold text-slate-600">{label}</span>
                  <AlignButtons
                    value={form[key]}
                    onChange={(value) =>
                      setForm((current) => ({ ...current, [key]: value }))
                    }
                  />
                </div>
              ))}
            </div>
          </Field>
        </div>
      </div>
    </Modal>
  );
}
