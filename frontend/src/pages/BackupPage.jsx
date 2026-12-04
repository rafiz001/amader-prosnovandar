import { useEffect, useRef, useState } from 'react';
import { useToast } from '../context/ToastContext.jsx';
import { useResource } from '../hooks/useResource.js';
import { API, fileToBase64, saveDownload } from '../lib/api.js';
import { bnNum } from '../lib/utils.js';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  ErrorBlock,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  Textarea,
} from '../components/ui/index.js';

function RestoreResult({ result }) {
  const full = result.scope === 'full';
  return (
    <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm leading-relaxed text-emerald-800">
      <p className="font-semibold">পুনরুদ্ধার সম্পন্ন হয়েছে</p>
      {full ? (
        <p className="mt-1">
          {bnNum(result.classes)}টি শ্রেণি, {bnNum(result.subjects)}টি বিষয়,{' '}
          {bnNum(result.questions)}টি প্রশ্ন ও {bnNum(result.papers)}টি সংরক্ষিত প্রশ্নপত্র পাওয়া
          গেছে।
        </p>
      ) : (
        <p className="mt-1">
          নতুন শ্রেণি {bnNum(result.classes_created)}টি, নতুন বিষয় {bnNum(result.subjects_created)}টি
          ও নতুন প্রশ্ন {bnNum(result.questions_added)}টি যোগ হয়েছে
          {result.questions_skipped_duplicate
            ? `; ${bnNum(result.questions_skipped_duplicate)}টি নকল প্রশ্ন বাদ গেছে`
            : ''}
          ।
        </p>
      )}
    </div>
  );
}

const AI_KIND_LABELS = {
  mcq: { bn: 'বহুনির্বাচনি', en: 'MCQ' },
  true_false: { bn: 'সত্য/মিথ্যা', en: 'True/False' },
  text: { bn: 'লিখিত', en: 'Written' },
};

function aiTypeLabel(type, lang) {
  return `${type.name} (${AI_KIND_LABELS[type.kind]?.[lang] || type.kind})`;
}

function buildAiPrompt({
  lang = 'bn',
  className,
  subjectName,
  types = [],
  chapters = [],
  typeName = '',
  typeKind = '',
  instruction = '',
  chapterName = '',
}) {
  const selectedKind = typeKind || (typeName ? 'text' : '');
  const typeList = types.length
    ? types
        .map((type) => {
          const description = (type.description || '').trim();
          return `- ${aiTypeLabel(type, lang)}${description ? `: ${description}` : ''}`;
        })
        .join('\n')
    : lang === 'en'
      ? '- MCQ (mcq)\n- True/False (true_false)\n- Plain (text)'
      : '- MCQ (বহুনির্বাচনি)\n- True/False (সত্য/মিথ্যা)\n- Plain (লিখিত)';
  const chapterList = chapters.length
    ? chapters.map((name) => `- ${name}`).join('\n')
    : lang === 'en'
      ? '- (no chapters yet; omit the chapter field)'
      : '- (এখনো কোনো অধ্যায় নেই; chapter বাদ দাও)';
  const typeTarget = typeName
    ? lang === 'en'
      ? `Use exactly this question type for every question: ${typeName}`
      : `প্রতিটি প্রশ্নের type হবে ঠিক: ${typeName}`
    : lang === 'en'
      ? 'Choose one of the allowed question types below for each question.'
      : 'প্রতিটি প্রশ্নের জন্য নিচের ব্যবহারযোগ্য ধরনগুলোর একটি বেছে নাও।';
  const chapterTarget = chapterName
    ? lang === 'en'
      ? `Use exactly this chapter for every question: ${chapterName}`
      : `প্রতিটি প্রশ্নের chapter হবে ঠিক: ${chapterName}`
    : lang === 'en'
      ? 'Use one of the chapter names below when it fits; otherwise omit the chapter field.'
      : 'প্রযোজ্য হলে নিচের অধ্যায়ের নামগুলোর একটি ব্যবহার করো; না হলে chapter বাদ দাও।';
  const instructionNote = instruction.trim()
    ? lang === 'en'
      ? `Section instruction for context only (do not repeat it in any question): ${instruction.trim()}`
      : `শুধু প্রসঙ্গ হিসেবে বিভাগীয় নির্দেশনা (কোনো প্রশ্নে এটি হুবহু লিখবে না): ${instruction.trim()}`
    : lang === 'en'
      ? 'Section instructions are managed by the app; do not add instruction lines to individual questions.'
      : 'বিভাগীয় নির্দেশনা অ্যাপ নিজেই পরিচালনা করে; আলাদা প্রশ্নে কোনো নির্দেশনা লাইন যোগ করবে না।';

  const exampleQuestion = typeName
    ? {
        type: typeName,
        ...(chapterName ? { chapter: chapterName } : {}),
        text: 'Question text; Markdown and inline math like $...$ are supported',
        math: 'Optional display LaTeX',
        ...(selectedKind === 'mcq'
          ? {
              options: ['Option 1', 'Option 2', 'Option 3', 'Option 4'],
              correct_option: 1,
            }
          : {}),
        ...(selectedKind === 'true_false' ? { answer: 'true' } : {}),
        ...(selectedKind === 'text' ? { answer: 'Optional model answer' } : {}),
        description: 'Solution or explanation (optional)',
        marks: 1,
        difficulty: 'medium',
        lang: 'bn',
        font_pt: 0,
        align: '',
      }
    : {
        type: 'MCQ',
        chapter: 'Chapter name (optional)',
        text: 'Question text; Markdown and inline math like $...$ are supported',
        math: 'Optional display LaTeX',
        options: ['Option 1', 'Option 2', 'Option 3', 'Option 4'],
        correct_option: 1,
        answer: 'true',
        description: 'Solution or explanation (optional)',
        marks: 1,
        difficulty: 'medium',
        lang: 'bn',
        font_pt: 0,
        align: '',
      };
  const example = JSON.stringify({ questions: [exampleQuestion] }, null, 2);

  if (lang === 'en') {
    return `You are generating questions for a school question bank.
Return the JSON inside ONE fenced code block labeled json (\`\`\`json ... \`\`\`). Put the JSON in that code block, not as plain text, and add nothing outside the code block.

Class: ${className || '—'}
Subject: ${subjectName || '—'}
${typeTarget}
Allowed question types:
${typeList}

${chapterTarget}
Chapters:
${chapterList}

${instructionNote}

Example JSON (use these exact keys):
${example}

Rules:
- type: use the exact question type name above; do not invent one.
- mcq: options must be exactly 4 non-empty strings; correct_option must be 1 to 4.
- true_false: answer must be "true" or "false"; do not include options.
- text: answer is optional; do not include options.
- Each question needs at least one of text or math.
- marks must be zero or a positive number; difficulty: easy / medium / hard.
- lang: a language code such as bn, en, ar.
- font_pt: 0 means use the paper's default size; align: "", left, center, right, justify.
- Do not include an instruction field in individual questions.`;
  }

  return `তুমি একটি প্রশ্নব্যাংকের জন্য প্রশ্ন তৈরি করবে।
JSON-টি একটি json লেবেলযুক্ত fenced code block-এর ভেতরে দাও (\`\`\`json ... \`\`\`)। JSON প্লেইন টেক্সটে দিও না, এবং কোড ব্লকের বাইরে কোনো ব্যাখ্যা বা অতিরিক্ত লেখা দিও না।

শ্রেণি: ${className || '—'}
বিষয়: ${subjectName || '—'}
${typeTarget}
ব্যবহারযোগ্য প্রশ্নের ধরন:
${typeList}

${chapterTarget}
অধ্যায়:
${chapterList}

${instructionNote}

উদাহরণ JSON (ঠিক এই কীগুলো ব্যবহার করো):
${example}

নিয়ম:
- type: উপরের প্রশ্নের ধরনের ঠিক নামটি ব্যবহার করো; নতুন নাম বানাবে না।
- mcq: options ঠিক ৪টি অখালি স্ট্রিং; correct_option 1 থেকে 4।
- true_false: answer অবশ্যই "true" বা "false"; options দিও না।
- text: answer ঐচ্ছিক; options দিও না।
- প্রতিটি প্রশ্নে text অথবা math এর অন্তত একটি থাকতে হবে।
- marks শূন্য বা ধনাত্মক সংখ্যা; difficulty: easy / medium / hard।
- lang: bn, en, ar ইত্যাদি ভাষা কোড।
- font_pt: 0 = প্রশ্নপত্রের সাধারণ আকার; align: "", left, center, right, justify।
- আলাদা প্রশ্নে instruction ফিল্ড দিও না।`;
}

function textToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}

export function BackupPage() {
  const toast = useToast();
  const { data: classes, loading, error, reload } = useResource(() => API.classes.list(), []);

  const [classId, setClassId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [busy, setBusy] = useState('');
  const [file, setFile] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState(null);
  const fileRef = useRef(null);

  const [aiClassId, setAiClassId] = useState('');
  const [aiSubjectId, setAiSubjectId] = useState('');
  const [aiTypeId, setAiTypeId] = useState('');
  const [aiChapterId, setAiChapterId] = useState('');
  const [aiInstruction, setAiInstruction] = useState('');
  const [aiPromptLang, setAiPromptLang] = useState('bn');
  const [aiJson, setAiJson] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState(null);

  useEffect(() => {
    if (classId && classes && !classes.some((cls) => String(cls.id) === classId)) {
      setClassId('');
    }
  }, [classes, classId]);

  const selection = () => ({
    ...(classId ? { class_id: Number(classId) } : { all_classes: true }),
    ...(dateFrom ? { date_from: dateFrom } : {}),
    ...(dateTo ? { date_to: dateTo } : {}),
  });

  const {
    data: preview,
    loading: previewLoading,
    error: previewError,
    reload: reloadPreview,
  } = useResource(() => API.backup.preview(selection()), [classId, dateFrom, dateTo]);

  const { data: aiSubjects } = useResource(
    () => (aiClassId ? API.subjects.list(Number(aiClassId)) : Promise.resolve([])),
    [aiClassId]
  );
  const { data: aiTypes, reload: reloadAiTypes } = useResource(
    () => (aiSubjectId ? API.types.list(Number(aiSubjectId)) : Promise.resolve([])),
    [aiSubjectId]
  );
  const { data: aiChapters } = useResource(
    () => (aiSubjectId ? API.chapters.list(Number(aiSubjectId)) : Promise.resolve([])),
    [aiSubjectId]
  );

  useEffect(() => {
    if (!aiTypeId) {
      setAiInstruction('');
      return;
    }
    const selected = (aiTypes || []).find((type) => String(type.id) === String(aiTypeId));
    setAiInstruction(selected?.description || '');
  }, [aiTypeId, aiTypes]);

  const fullBackup = async () => {
    setBusy('full');
    try {
      const backup = await API.backup.exportFull();
      const path = await saveDownload(backup);
      toast.success(path ? `ব্যাকআপ সংরক্ষিত হয়েছে: ${path}` : 'সম্পূর্ণ ব্যাকআপ ডাউনলোড হয়েছে');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy('');
    }
  };

  const classBackup = async () => {
    if (dateFrom && dateTo && dateFrom > dateTo) {
      return toast.error('শুরুর তারিখ শেষ তারিখের পরে হতে পারে না');
    }
    if (preview && preview.questions === 0) {
      return toast.error('এই নির্বাচনে কোনো প্রশ্ন নেই');
    }
    setBusy('class');
    try {
      const backup = await API.backup.exportClass(selection());
      const path = await saveDownload(backup);
      toast.success(path ? `ব্যাকআপ সংরক্ষিত হয়েছে: ${path}` : 'ব্যাকআপ ডাউনলোড হয়েছে');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy('');
    }
  };

  const aiClass = (classes || []).find(
    (cls) => String(cls.id) === String(aiClassId)
  );
  const aiSubject = (aiSubjects || []).find(
    (sub) => String(sub.id) === String(aiSubjectId)
  );
  const aiType = (aiTypes || []).find(
    (type) => String(type.id) === String(aiTypeId)
  );
  const aiChapter = (aiChapters || []).find(
    (chapter) => String(chapter.id) === String(aiChapterId)
  );
  const aiPrompt = buildAiPrompt({
    lang: aiPromptLang,
    className: aiClass?.name,
    subjectName: aiSubject?.name,
    types: aiTypes || [],
    chapters: (aiChapters || []).map((chapter) => chapter.name),
    typeName: aiType?.name,
    typeKind: aiType?.kind,
    instruction: aiInstruction,
    chapterName: aiChapter?.name,
  });

  const copyAiPrompt = async () => {
    try {
      await navigator.clipboard.writeText(aiPrompt);
      toast.success('নির্দেশনা কপি হয়েছে');
    } catch {
      toast.error('কপি করা যায়নি; লেখাটি হাতে সিলেক্ট করে কপি করুন');
    }
  };

  const importAiQuestions = async () => {
    if (!aiClass || !aiSubject) {
      return toast.error('প্রথমে শ্রেণি ও বিষয় বাছুন');
    }
    let parsed;
    try {
      const cleaned = aiJson
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '');
      parsed = JSON.parse(cleaned);
    } catch {
      return toast.error('JSON সঠিকভাবে পার্স করা যায়নি');
    }
    const questions = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.questions)
        ? parsed.questions
        : null;
    if (!questions || questions.length === 0) {
      return toast.error('JSON-এ “questions” অ্যারে পাওয়া যায়নি');
    }

    const declaredTypes = aiType ? [aiType] : aiTypes || [];
    const questionTypes = declaredTypes.map((type) => ({
      name: type.name,
      kind: type.kind,
      description:
        aiType && String(type.id) === String(aiType.id)
          ? aiInstruction.trim()
          : type.description || '',
    }));
    const chapters = aiChapter
      ? [
          {
            name: aiChapter.name,
            position: aiChapter.position ?? 0,
            description: aiChapter.description || '',
          },
        ]
      : (aiChapters || []).map((chapter) => ({
          name: chapter.name,
          position: chapter.position ?? 0,
          description: chapter.description || '',
        }));
    const preparedQuestions = questions.map((question) => {
      if (!question || typeof question !== 'object' || Array.isArray(question)) {
        return question;
      }
      const next = { ...question };
      if (aiType) next.type = aiType.name;
      if (aiChapter) next.chapter = aiChapter.name;
      delete next.instruction;
      return next;
    });

    const doc = {
      format: 'question-bank',
      version: 2,
      classes: [
        {
          name: aiClass.name,
          description: '',
          subjects: [
            {
              name: aiSubject.name,
              code: '',
              chapters,
              question_types: questionTypes,
              questions: preparedQuestions,
            },
          ],
        },
      ],
      files: [],
    };
    setAiBusy(true);
    setAiResult(null);
    try {
      const data_base64 = textToBase64(JSON.stringify(doc));
      const outcome = await API.transfer.importFile({
        data_base64,
        filename: 'ai-questions.json',
        format: 'json',
        mode: 'merge',
      });
      setAiResult(outcome);
      toast.success(`${bnNum(outcome.questions_added)}টি প্রশ্ন যোগ হয়েছে`);
      reloadPreview();
      if (aiType) reloadAiTypes();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setAiBusy(false);
    }
  };

  const pickFile = (picked) => {
    if (!picked) return;
    setFile(picked);
    setResult(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const restore = async () => {
    if (!file) return;
    setRestoring(true);
    try {
      const data_base64 = await fileToBase64(file);
      const outcome = await API.backup.restore({ data_base64, filename: file.name });
      setResult(outcome);
      setFile(null);
      toast.success('পুনরুদ্ধার সম্পন্ন হয়েছে');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRestoring(false);
      setConfirming(false);
    }
  };

  if (loading) return <LoadingBlock label="ব্যাকআপ তথ্য লোড হচ্ছে…" />;
  if (error) return <ErrorBlock error={error} onRetry={reload} />;

  const list = classes || [];
  const isSqliteFile = !!file && /\.(sqlite|db)$/i.test(file.name);

  return (
    <>
      <PageHeader
        title="ব্যাকআপ ও পুনরুদ্ধার"
        subtitle="শ্রেণিভিত্তিক বা সম্পূর্ণ ডেটার ব্যাকআপ রাখুন এবং প্রয়োজনে ফিরিয়ে আনুন।"
        icon="database"
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="সম্পূর্ণ ব্যাকআপ"
            subtitle="সব শ্রেণি, বিষয়, প্রশ্ন, ছবি, সংরক্ষিত প্রশ্নপত্র ও পৃষ্ঠা প্রিসেট"
            icon="database"
          />
          <div className="space-y-3 p-4 sm:p-5">
            <p className="text-sm leading-relaxed text-slate-600">
              একটি SQLite ব্যাকআপ ফাইলে বর্তমান সব তথ্য সংরক্ষিত হয়। পুনরুদ্ধার করলে বর্তমান সব তথ্য
              এই ব্যাকআপ দিয়ে প্রতিস্থাপিত হবে।
            </p>
            <Button icon="save" loading={busy === 'full'} onClick={fullBackup}>
              সম্পূর্ণ ব্যাকআপ সংরক্ষণ করুন
            </Button>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="শ্রেণিভিত্তিক ব্যাকআপ"
            subtitle="এক বা সব শ্রেণির প্রশ্ন; চাইলে তারিখের সীমা দিয়ে"
            icon="layers"
          />
          <div className="space-y-3 p-4 sm:p-5">
            {list.length === 0 ? (
              <p className="text-sm text-slate-500">
                ব্যাকআপ নেওয়ার আগে একটি শ্রেণি তৈরি করুন।
              </p>
            ) : (
              <>
                <Field label="শ্রেণি">
                  <Select value={classId} onChange={(e) => setClassId(e.target.value)}>
                    <option value="">সব শ্রেণি</option>
                    {list.map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.name} · {bnNum(cls.subject_count)}টি বিষয়
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="তারিখ থেকে" hint="খালি = শুরুর সীমা নেই">
                    <Input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                    />
                  </Field>
                  <Field label="তারিখ পর্যন্ত" hint="খালি = শেষের সীমা নেই">
                    <Input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                    />
                  </Field>
                </div>
                <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-sm text-indigo-800">
                  {previewError ? (
                    <span className="text-rose-700">{previewError.message}</span>
                  ) : previewLoading || !preview ? (
                    'গণনা হচ্ছে…'
                  ) : (
                    <>
                      এই নির্বাচনে <strong>{bnNum(preview.questions)}</strong>টি প্রশ্ন,{' '}
                      {bnNum(preview.subjects)}টি বিষয় ও {bnNum(preview.classes)}টি শ্রেণি আছে।
                    </>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  তারিখ যাচাইয়ে প্রশ্নের শেষ হালনাগাদের তারিখ (না থাকলে তৈরির তারিখ) ধরা হয়।
                  ব্যাকআপটি JSON ফাইলে সংরক্ষিত হবে।
                </p>
                <Button
                  icon="save"
                  loading={busy === 'class'}
                  onClick={classBackup}
                  disabled={preview?.questions === 0}
                >
                  ব্যাকআপ সংরক্ষণ করুন
                </Button>
              </>
            )}
          </div>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader
          title="পুনরুদ্ধার"
          subtitle="সম্পূর্ণ ব্যাকআপ (SQLite) বা শ্রেণিভিত্তিক ব্যাকআপ (JSON) ফাইল"
          icon="upload"
        />
        <div className="space-y-4 p-4 sm:p-5">
          <input
            ref={fileRef}
            type="file"
            accept=".sqlite,.db,.json,.yml,.yaml,application/json,application/vnd.sqlite3"
            className="hidden"
            onChange={(e) => pickFile(e.target.files?.[0])}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" icon="upload" onClick={() => fileRef.current?.click()}>
              ব্যাকআপ ফাইল নির্বাচন করুন
            </Button>
            {file && <Badge tone="slate">{file.name}</Badge>}
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm leading-relaxed text-amber-800">
            <p className="font-semibold">সতর্কতা</p>
            <p className="mt-1">
              SQLite সম্পূর্ণ ব্যাকআপ পুনরুদ্ধার করলে বর্তমান সব শ্রেণি, প্রশ্ন ও সংরক্ষিত প্রশ্নপত্র
              প্রতিস্থাপিত হবে।
            </p>
            <p className="mt-1 font-semibold">
              JSON শ্রেণি ব্যাকআপে আগের কোনো প্রশ্ন মুছে যায় না। একই নামের শ্রেণি/বিষয়ে শুধু নতুন
              প্রশ্ন যোগ হয় এবং হুবহু একই প্রশ্ন নকল হিসেবে বাদ যায়।
            </p>
          </div>

          {result && <RestoreResult result={result} />}

          <Button
            icon="refresh"
            disabled={!file || restoring}
            loading={restoring}
            onClick={() => setConfirming(true)}
          >
            পুনরুদ্ধার করুন
          </Button>
        </div>
      </Card>

      <Card className="mt-4">
        <CardHeader
          title="AI / JSON থেকে প্রশ্ন যোগ করুন"
          subtitle="AI-জেনারেটেড JSON পেস্ট করে নির্বাচিত শ্রেণি ও বিষয়ে প্রশ্ন যোগ করুন"
          icon="sparkles"
        />
        <div className="space-y-4 p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="শ্রেণি">
              <Select
                value={aiClassId}
                onChange={(e) => {
                  setAiClassId(e.target.value);
                  setAiSubjectId('');
                  setAiTypeId('');
                  setAiChapterId('');
                  setAiInstruction('');
                  setAiResult(null);
                }}
              >
                <option value="">— নির্বাচন করুন —</option>
                {list.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="বিষয়" hint="প্রশ্নগুলো এই বিষয়ে যোগ হবে">
              <Select
                value={aiSubjectId}
                onChange={(e) => {
                  setAiSubjectId(e.target.value);
                  setAiTypeId('');
                  setAiChapterId('');
                  setAiInstruction('');
                  setAiResult(null);
                }}
                disabled={!aiClassId}
              >
                <option value="">— নির্বাচন করুন —</option>
                {(aiSubjects || []).map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="বিভাগ / প্রশ্নের ধরন"
              hint="একটি ধরন বাছলে সব প্রশ্ন সেই ধরনে যাবে; খালি রাখলে AI নিজে বেছে নেবে"
            >
              <Select
                value={aiTypeId}
                onChange={(e) => {
                  setAiTypeId(e.target.value);
                  setAiResult(null);
                }}
                disabled={!aiSubjectId}
              >
                <option value="">— AI নিজে বেছে নেবে —</option>
                {(aiTypes || []).map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name} ({AI_KIND_LABELS[type.kind]?.bn || type.kind})
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="অধ্যায়"
              hint="একটি অধ্যায় বাছলে সব প্রশ্ন সেই অধ্যায়ে যাবে; খালি রাখলে AI/JSON-এর অধ্যায় ব্যবহার হবে"
            >
              <Select
                value={aiChapterId}
                onChange={(e) => {
                  setAiChapterId(e.target.value);
                  setAiResult(null);
                }}
                disabled={!aiSubjectId}
              >
                <option value="">— অধ্যায় ছাড়া / AI নিজে বেছে নেবে —</option>
                {(aiChapters || []).map((chapter) => (
                  <option key={chapter.id} value={chapter.id}>
                    {chapter.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {aiType ? (
            <Field
              label="বিভাগীয় নির্দেশনা"
              hint="প্রশ্নের ধরনের সঙ্গে সংরক্ষিত হবে এবং প্রশ্নপত্রে এই বিভাগের নিচে দেখাবে"
            >
              <Textarea
                rows={2}
                value={aiInstruction}
                onChange={(e) => {
                  setAiInstruction(e.target.value);
                  setAiResult(null);
                }}
                placeholder="যেমন: নিচের প্রশ্নগুলোর সঠিক উত্তর নির্বাচন করো।"
              />
            </Field>
          ) : (
            <p className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs leading-relaxed text-slate-500">
              নির্দিষ্ট বিভাগ বাছলে তার বিভাগীয় নির্দেশনা এখানে সম্পাদনা করা যাবে এবং তা AI-এর
              নির্দেশনায় যোগ হবে।
            </p>
          )}

          <details className="rounded-lg border border-slate-200 bg-slate-50/70">
            <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium text-slate-700">
              AI-এর জন্য নির্দেশনা (কপি করে AI-কে দিন)
            </summary>
            <div className="space-y-2 border-t border-slate-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  নির্দেশনার ভাষা
                </span>
                <Select
                  value={aiPromptLang}
                  onChange={(e) => setAiPromptLang(e.target.value)}
                  className="max-w-[10rem]"
                  aria-label="নির্দেশনার ভাষা"
                >
                  <option value="bn">বাংলা</option>
                  <option value="en">ইংরেজি</option>
                </Select>
              </div>
              <textarea
                readOnly
                value={aiPrompt}
                rows={14}
                className="w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-700"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                icon="file"
                onClick={copyAiPrompt}
              >
                নির্দেশনা কপি করুন
              </Button>
            </div>
          </details>

          <Field
            label="JSON"
            hint='AI-এর আউটপুট এখানে পেস্ট করুন — { "questions": [ ... ] } অথবা সরাসরি একটি অ্যারে'
          >
            <textarea
              value={aiJson}
              onChange={(e) => {
                setAiJson(e.target.value);
                setAiResult(null);
              }}
              rows={10}
              placeholder={'{\n  "questions": [ ... ]\n}'}
              className="w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs leading-relaxed text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
            />
          </Field>

          {aiResult && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-sm text-emerald-800">
              {bnNum(aiResult.questions_added)}টি প্রশ্ন যোগ হয়েছে
              {aiResult.questions_skipped_duplicate
                ? `; ${bnNum(aiResult.questions_skipped_duplicate)}টি নকল প্রশ্ন বাদ গেছে`
                : ''}
              ।
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              icon="plus"
              loading={aiBusy}
              onClick={importAiQuestions}
              disabled={!aiSubjectId || !aiJson.trim()}
            >
              প্রশ্ন যোগ করুন
            </Button>
            <span className="text-xs text-slate-500">
              আগের কোনো প্রশ্ন মুছে যাবে না; হুবহু একই প্রশ্ন নকল হিসেবে বাদ যাবে।
            </span>
          </div>
        </div>
      </Card>

      <ConfirmDialog
        open={confirming}
        title="ব্যাকআপ পুনরুদ্ধার করবেন?"
        message={
          isSqliteFile
            ? 'এটি একটি সম্পূর্ণ ব্যাকআপ। বর্তমান সব ডেটা প্রতিস্থাপিত হবে। চালিয়ে যাবেন?'
            : 'শ্রেণিভিত্তিক ব্যাকআপ হলে নতুন শ্রেণি বা প্রশ্ন যোগ হবে; আগের কোনো প্রশ্ন মুছে যাবে না। চালিয়ে যাবেন?'
        }
        confirmLabel="পুনরুদ্ধার করুন"
        tone="primary"
        loading={restoring}
        onCancel={() => !restoring && setConfirming(false)}
        onConfirm={restore}
      />
    </>
  );
}
