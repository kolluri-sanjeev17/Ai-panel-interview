import React, { useState, useEffect, useRef, useCallback } from "react";
import mammoth from "mammoth";

/* ============================== DESIGN TOKENS ============================== */
const C = {
  bg: "#12141A",
  panel: "#191C24",
  panelRaised: "#20242E",
  line: "#2C3140",
  paper: "#F1EDE3",
  ink: "#E7E4DA",
  inkDim: "#9098AC",
  muted: "#5B6274",
};
const AGENT_COLORS = {
  technical: "#4C86B0",
  culture: "#6E9B72",
  hiring_manager: "#C99A3E",
  skeptic: "#B0543F",
  judge: "#8C6BA8",
};
const FONTS = `@import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=IBM+Plex+Sans:wght@400;500&family=IBM+Plex+Mono:wght@400;500&display=swap');`;

const AGENTS = [
  {
    id: "technical",
    name: "Technical Agent",
    focus: "technical skill, depth of experience, and problem-solving ability",
    brief:
      "You evaluate the candidate's technical skill and depth against what the job requires. You judge whether their demonstrated ability is sufficient for this specific role.",
  },
  {
    id: "culture",
    name: "HR/Culture Agent",
    focus: "communication, teamwork, and honesty",
    brief:
      "You evaluate the candidate's communication quality, teamwork signals, and honesty/consistency. You judge whether they fit the role and team culturally.",
  },
  {
    id: "hiring_manager",
    name: "Hiring Manager Agent",
    focus: "compensation fit versus budget and value",
    brief:
      "You evaluate the financial angle: what the candidate is asking for (if stated), what a reasonable budget for this role looks like, and whether the candidate is worth that cost.",
  },
  {
    id: "skeptic",
    name: "Skeptic Agent",
    focus: "contradictions, exaggerations, and red flags",
    brief:
      "You actively hunt for flaws: contradictions between resume/transcript/interview, exaggerated claims, vague or dodged answers, and any red flags — skill-related or behavioral/emotional.",
  },
];
const AGENT_MAP = Object.fromEntries(AGENTS.map((a) => [a.id, a]));

/* ============================== API HELPERS ============================== */
async function callClaude(system, user) {
  // NOTE: this now hits our own local proxy server (see server.js) at /api/claude,
  // which attaches the API key and forwards to Anthropic. Calling
  // api.anthropic.com directly from the browser will fail (CORS) and would
  // expose your API key to anyone viewing page source / devtools.
  const res = await fetch("/api/claude", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      max_tokens: 1000,
      system,
      messages: [{ role: "user", content: user }],
    }),
  });
  if (!res.ok) throw new Error(`API error ${res.status}`);
  const data = await res.json();
  const block = (data.content || []).find((b) => b.type === "text");
  return block ? block.text.trim() : "";
}

function extractJSON(raw) {
  let s = raw.trim();
  s = s.replace(/^```json/i, "").replace(/^```/, "").replace(/```$/, "").trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("no json found");
  return JSON.parse(s.slice(start, end + 1));
}

async function callClaudeJSON(system, user) {
  const fullSystem =
    system + "\n\nRespond with ONLY valid JSON. No markdown fences, no commentary before or after.";
  const raw = await callClaude(fullSystem, user);
  try {
    return extractJSON(raw);
  } catch (e) {
    return { _parseError: true, _raw: raw };
  }
}

/* ============================== STORAGE ============================== */
// window.storage only exists inside Claude.ai's artifact sandbox. Outside of
// it (e.g. running locally in VS Code) we fall back to plain localStorage so
// the app still persists candidates between refreshes.
async function loadCandidates() {
  try {
    if (window.storage && window.storage.get) {
      const r = await window.storage.get("candidates", false);
      return r ? JSON.parse(r.value) : [];
    }
    const raw = localStorage.getItem("candidates");
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}
async function saveCandidates(list) {
  try {
    if (window.storage && window.storage.set) {
      await window.storage.set("candidates", JSON.stringify(list), false);
      return;
    }
    localStorage.setItem("candidates", JSON.stringify(list));
  } catch {}
}

/* ============================== FILE PARSING ============================== */
let pdfjsLoadPromise = null;
function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (pdfjsLoadPromise) return pdfjsLoadPromise;
  pdfjsLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
    script.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      resolve(window.pdfjsLib);
    };
    script.onerror = () => reject(new Error("Couldn't load PDF reader"));
    document.head.appendChild(script);
  });
  return pdfjsLoadPromise;
}

async function extractPdfText(file) {
  const pdfjsLib = await loadPdfJs();
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  let text = "";
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    text += content.items.map((it) => it.str).join(" ") + "\n\n";
  }
  return text.trim();
}

async function extractFileText(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) {
    return await extractPdfText(file);
  }
  if (name.endsWith(".docx")) {
    const buf = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer: buf });
    return result.value;
  }
  if (name.endsWith(".txt") || name.endsWith(".md")) {
    return await file.text();
  }
  throw new Error("unsupported");
}

/* ============================== SMALL UI PRIMITIVES ============================== */
function Eyebrow({ children, color }) {
  return (
    <div
      style={{
        fontFamily: "'IBM Plex Mono', monospace",
        fontSize: 11,
        letterSpacing: "0.14em",
        textTransform: "uppercase",
        color: color || C.inkDim,
      }}
    >
      {children}
    </div>
  );
}

function Btn({ children, onClick, disabled, primary, style }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        fontFamily: "'IBM Plex Mono', monospace",
        fontSize: 12,
        letterSpacing: "0.04em",
        textTransform: "uppercase",
        padding: "10px 18px",
        borderRadius: 3,
        cursor: disabled ? "default" : "pointer",
        border: `1px solid ${primary ? "#D9B15C" : C.line}`,
        background: primary ? "#D9B15C" : C.panelRaised,
        color: primary ? "#14161C" : C.ink,
        opacity: disabled ? 0.4 : 1,
        fontWeight: primary ? 600 : 400,
        ...style,
      }}
    >
      {children}
    </button>
  );
}

function TextOrFile({ label, value, onChange, rows = 5 }) {
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const handleFile = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    setErr(null);
    setBusy(true);
    try {
      const text = await extractFileText(f);
      if (!text.trim()) {
        setErr("That file appears to have no extractable text (likely a scanned image PDF) — try pasting the text instead.");
      } else {
        onChange(text);
      }
    } catch {
      setErr("Couldn't read that file — upload a .pdf/.txt/.docx, or paste the text directly.");
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  };
  return (
    <div style={{ marginBottom: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
        <Eyebrow>{label}</Eyebrow>
        <button
          onClick={() => fileRef.current.click()}
          style={{
            fontFamily: "'IBM Plex Mono', monospace",
            fontSize: 10.5,
            color: "#D9B15C",
            background: "none",
            border: "none",
            cursor: "pointer",
            textTransform: "uppercase",
          }}
        >
          {busy ? "reading…" : "↑ upload .pdf / .docx / .txt"}
        </button>
        <input ref={fileRef} type="file" accept=".pdf,.txt,.docx,.md" style={{ display: "none" }} onChange={handleFile} />
      </div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        placeholder="Paste text here, or upload a file…"
        style={{
          width: "100%",
          fontFamily: "'IBM Plex Sans', sans-serif",
          fontSize: 13.5,
          background: C.panel,
          border: `1px solid ${C.line}`,
          borderRadius: 4,
          color: C.ink,
          padding: 12,
          resize: "vertical",
        }}
      />
      {err && <div style={{ color: AGENT_COLORS.skeptic, fontSize: 11.5, marginTop: 4 }}>{err}</div>}
    </div>
  );
}

function EvidenceCard({ claim, evidence, insufficient, color }) {
  return (
    <div
      style={{
        background: C.panelRaised,
        border: `1px solid ${C.line}`,
        borderLeft: `3px solid ${insufficient ? C.muted : color}`,
        borderRadius: 3,
        padding: "10px 12px",
        marginBottom: 8,
      }}
    >
      <div style={{ fontSize: 13.5, color: C.ink, marginBottom: insufficient ? 0 : 5, lineHeight: 1.4 }}>{claim}</div>
      {!insufficient && evidence && (
        <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 11.5, color: C.inkDim, lineHeight: 1.5, borderLeft: `2px solid ${C.line}`, paddingLeft: 8 }}>
          “{evidence}”
        </div>
      )}
      {insufficient && (
        <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, color: C.muted, marginTop: 4 }}>
          ⚠ insufficient information to judge this
        </div>
      )}
    </div>
  );
}

function AgentTag({ agentId, sub }) {
  const a = AGENT_MAP[agentId] || { name: "Judge" };
  const color = AGENT_COLORS[agentId] || AGENT_COLORS.judge;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
      <span style={{ width: 8, height: 8, borderRadius: "50%", background: color, display: "inline-block" }} />
      <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 600, fontSize: 13.5, color }}>{a.name}</span>
      {sub && <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10.5, color: C.muted }}>{sub}</span>}
    </div>
  );
}

/* ============================== MAIN APP ============================== */
export default function InterviewPanelApp() {
  const [candidates, setCandidates] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [compareResult, setCompareResult] = useState(null);
  const [comparing, setComparing] = useState(false);

  useEffect(() => {
    loadCandidates().then((c) => {
      setCandidates(c);
      setLoaded(true);
    });
  }, []);

  const persist = useCallback((next) => {
    setCandidates(next);
    saveCandidates(next);
  }, []);

  const updateCandidate = useCallback(
    (id, patch) => {
      setCandidates((prev) => {
        const next = prev.map((c) => (c.id === id ? { ...c, ...(typeof patch === "function" ? patch(c) : patch) } : c));
        saveCandidates(next);
        return next;
      });
    },
    []
  );

  const addCandidate = () => {
    const id = "cand_" + Date.now();
    const c = {
      id,
      name: "",
      jobDescription: "",
      resumeText: "",
      academicText: "",
      profile: null,
      phase: "intake", // intake -> interview -> assessment -> debate -> final -> report -> done
      interviewLog: [], // {role:'interviewer'|'candidate', text}
      interviewComplete: false,
      assessments: {}, // agentId -> {stance, points, summary}
      debateRounds: 5,
      debate: [], // {round, agentId, statement, responds_to, opinion_changed, shift_explanation}
      finalEvidence: {}, // agentId -> {points:[{point,evidence}]}
      judge: null,
      report: null,
      createdAt: Date.now(),
    };
    persist([...candidates, c]);
    setActiveId(id);
  };

  const deleteCandidate = (id) => {
    persist(candidates.filter((c) => c.id !== id));
    if (activeId === id) setActiveId(null);
  };

  const active = candidates.find((c) => c.id === activeId);
  const doneCandidates = candidates.filter((c) => c.phase === "done");

  const runComparison = async () => {
    setComparing(true);
    setCompareResult(null);
    try {
      const system =
        "You are a neutral panel coordinator comparing multiple already-evaluated candidates. Base your comparison ONLY on the recommendation, confidence, strengths, and concerns already produced for each candidate — do not invent new information. Rank them best-fit to least-fit for their respective roles and explain the ranking reasoning, citing specific strengths/concerns already listed.";
      const payload = doneCandidates
        .map(
          (c, i) =>
            `Candidate ${i + 1}: ${c.name || "Unnamed"}\nRole: ${c.jobDescription.slice(0, 200)}\nRecommendation: ${c.report?.recommendation}\nConfidence: ${c.report?.confidence}\nStrengths: ${(c.report?.strengths || []).join("; ")}\nConcerns: ${(c.report?.concerns || []).join("; ")}`
        )
        .join("\n\n");
      const result = await callClaudeJSON(
        system,
        payload + `\n\nRespond as JSON: {"ranking": [{"name": "...", "reason": "..."}], "overall_note": "..."}`
      );
      setCompareResult(result);
    } catch (e) {
      setCompareResult({ _parseError: true });
    } finally {
      setComparing(false);
    }
  };

  if (!loaded) return null;

  return (
    <div style={{ background: C.bg, minHeight: "100%", fontFamily: "'IBM Plex Sans', sans-serif", color: C.ink }}>
      <style>{FONTS}{`
        ::selection { background: #D9B15C55; }
        textarea:focus, input:focus { outline: none; border-color: #D9B15C !important; }
      `}</style>

      {!active && (
        <Leaderboard
          candidates={candidates}
          onOpen={setActiveId}
          onAdd={addCandidate}
          onDelete={deleteCandidate}
          onCompare={runComparison}
          comparing={comparing}
          compareResult={compareResult}
          doneCount={doneCandidates.length}
        />
      )}
      {active && (
        <CandidateWorkspace
          candidate={active}
          onUpdate={(patch) => updateCandidate(active.id, patch)}
          onBack={() => {
            setActiveId(null);
            setCompareResult(null);
          }}
        />
      )}
    </div>
  );
}

/* ============================== LEADERBOARD ============================== */
function statusChip(phase, verdict) {
  if (phase === "done") {
    const color = verdict === "Select" ? AGENT_COLORS.culture : verdict === "Reject" ? AGENT_COLORS.skeptic : AGENT_COLORS.hiring_manager;
    return { label: verdict || "Decided", color };
  }
  const labels = {
    intake: "Awaiting details",
    interview: "In interview",
    assessment: "Panel reviewing",
    debate: "In debate",
    final: "Reaching verdict",
    report: "Finalizing report",
  };
  return { label: labels[phase] || phase, color: C.inkDim };
}

function Leaderboard({ candidates, onOpen, onAdd, onDelete, onCompare, comparing, compareResult, doneCount }) {
  return (
    <div style={{ maxWidth: 860, margin: "0 auto", padding: "40px 22px 60px" }}>
      <Eyebrow color="#D9B15C">Panel Review Board</Eyebrow>
      <h1 style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 38, fontWeight: 700, margin: "6px 0 4px" }}>
        Interview Panel Simulator
      </h1>
      <div style={{ color: C.inkDim, fontSize: 14, marginBottom: 30, maxWidth: 560 }}>
        Four independent AI panelists — Technical, HR/Culture, Hiring Manager, and Skeptic — evaluate each candidate separately, debate their findings, and a neutral Judge renders a verdict grounded only in evidence.
      </div>

      <div style={{ display: "flex", gap: 10, marginBottom: 28 }}>
        <Btn primary onClick={onAdd}>+ New candidate</Btn>
        {doneCount >= 2 && (
          <Btn onClick={onCompare} disabled={comparing}>
            {comparing ? "Comparing…" : "⇄ Compare candidates"}
          </Btn>
        )}
      </div>

      {compareResult && !compareResult._parseError && (
        <div style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 5, padding: 18, marginBottom: 28 }}>
          <Eyebrow color="#D9B15C">Comparative Ranking</Eyebrow>
          <div style={{ marginTop: 10 }}>
            {(compareResult.ranking || []).map((r, i) => (
              <div key={i} style={{ marginBottom: 10 }}>
                <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 600, fontSize: 14.5 }}>
                  #{i + 1} — {r.name}
                </div>
                <div style={{ fontSize: 13, color: C.inkDim, lineHeight: 1.5 }}>{r.reason}</div>
              </div>
            ))}
          </div>
          {compareResult.overall_note && (
            <div style={{ fontSize: 12.5, color: C.inkDim, marginTop: 8, borderTop: `1px solid ${C.line}`, paddingTop: 10 }}>
              {compareResult.overall_note}
            </div>
          )}
        </div>
      )}

      {candidates.length === 0 && (
        <div style={{ color: C.muted, fontFamily: "'IBM Plex Mono', monospace", fontSize: 12.5, padding: "30px 0" }}>
          No candidates yet. Add one to begin a review.
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {candidates
          .slice()
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((c) => {
            const chip = statusChip(c.phase, c.judge?.verdict);
            return (
              <div
                key={c.id}
                onClick={() => onOpen(c.id)}
                style={{
                  background: C.panel,
                  border: `1px solid ${C.line}`,
                  borderRadius: 5,
                  padding: "14px 16px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  cursor: "pointer",
                }}
              >
                <div>
                  <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 600, fontSize: 16 }}>
                    {c.name || "Unnamed candidate"}
                  </div>
                  <div style={{ fontSize: 12.5, color: C.inkDim, maxWidth: 420, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {c.jobDescription ? c.jobDescription.slice(0, 90) : "No job description yet"}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  {c.phase === "done" && c.report?.confidence && (
                    <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10.5, color: C.muted }}>
                      confidence: {c.report.confidence}
                    </span>
                  )}
                  <span
                    style={{
                      fontFamily: "'IBM Plex Mono', monospace",
                      fontSize: 10.5,
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                      color: chip.color,
                      border: `1px solid ${chip.color}55`,
                      borderRadius: 3,
                      padding: "4px 8px",
                    }}
                  >
                    {chip.label}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(c.id);
                    }}
                    style={{ background: "none", border: "none", color: C.muted, cursor: "pointer", fontSize: 12 }}
                  >
                    ✕
                  </button>
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
}

/* ============================== CANDIDATE WORKSPACE ============================== */
const PHASE_ORDER = ["intake", "interview", "assessment", "debate", "final", "report"];
const PHASE_LABELS = {
  intake: "01 Intake",
  interview: "02 Interview",
  assessment: "03 Assessment",
  debate: "04 Debate",
  final: "05 Verdict",
  report: "06 Report",
};

function CandidateWorkspace({ candidate, onUpdate, onBack }) {
  const currentIdx = PHASE_ORDER.indexOf(candidate.phase);
  const [tab, setTab] = useState(candidate.phase === "done" ? "report" : candidate.phase);

  useEffect(() => {
    setTab(candidate.phase === "done" ? "report" : candidate.phase);
  }, [candidate.phase]);

  return (
    <div style={{ maxWidth: 860, margin: "0 auto", padding: "26px 22px 60px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 18 }}>
        <div>
          <button onClick={onBack} style={{ background: "none", border: "none", color: C.inkDim, cursor: "pointer", fontFamily: "'IBM Plex Mono', monospace", fontSize: 11, padding: 0, marginBottom: 8 }}>
            ← Leaderboard
          </button>
          <h1 style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 26, fontWeight: 700, margin: 0 }}>
            {candidate.name || "Unnamed candidate"}
          </h1>
        </div>
      </div>

      {/* phase tabs */}
      <div style={{ display: "flex", gap: 2, marginBottom: 22, borderBottom: `1px solid ${C.line}`, flexWrap: "wrap" }}>
        {PHASE_ORDER.map((p, i) => {
          const reached = i <= Math.max(currentIdx, candidate.phase === "done" ? 5 : 0);
          return (
            <button
              key={p}
              disabled={!reached}
              onClick={() => reached && setTab(p)}
              style={{
                fontFamily: "'IBM Plex Mono', monospace",
                fontSize: 11,
                letterSpacing: "0.04em",
                padding: "9px 14px",
                background: "none",
                border: "none",
                borderBottom: tab === p ? "2px solid #D9B15C" : "2px solid transparent",
                color: tab === p ? "#D9B15C" : reached ? C.inkDim : C.muted,
                cursor: reached ? "pointer" : "default",
                textTransform: "uppercase",
              }}
            >
              {PHASE_LABELS[p]}
            </button>
          );
        })}
      </div>

      {tab === "intake" && <IntakePhase candidate={candidate} onUpdate={onUpdate} />}
      {tab === "interview" && <InterviewPhase candidate={candidate} onUpdate={onUpdate} />}
      {tab === "assessment" && <AssessmentPhase candidate={candidate} onUpdate={onUpdate} />}
      {tab === "debate" && <DebatePhase candidate={candidate} onUpdate={onUpdate} />}
      {tab === "final" && <FinalPhase candidate={candidate} onUpdate={onUpdate} />}
      {tab === "report" && <ReportPhase candidate={candidate} onUpdate={onUpdate} />}
    </div>
  );
}

/* ---------- PHASE 1: INTAKE ---------- */
function IntakePhase({ candidate, onUpdate }) {
  const [parsing, setParsing] = useState(false);
  const [err, setErr] = useState(null);

  const canParse = candidate.jobDescription.trim() && candidate.resumeText.trim();

  const runParse = async () => {
    setParsing(true);
    setErr(null);
    try {
      const system =
        "You are an information-extraction assistant. Extract a structured candidate profile from the resume and academic transcript provided. Do not invent information — use \"Not stated\" for anything missing. Respond as JSON: {\"skills\": [...], \"experience\": [...], \"education\": [...], \"projects\": [...], \"academic_record\": \"...\", \"notable_facts\": [...]}";
      const user = `RESUME:\n${candidate.resumeText}\n\nACADEMIC TRANSCRIPT:\n${candidate.academicText || "Not provided."}`;
      const profile = await callClaudeJSON(system, user);
      onUpdate({ profile, phase: "interview" });
    } catch (e) {
      setErr("Couldn't parse the documents. Try again.");
    } finally {
      setParsing(false);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 18 }}>
        <Eyebrow>Candidate name</Eyebrow>
        <input
          value={candidate.name}
          onChange={(e) => onUpdate({ name: e.target.value })}
          placeholder="e.g. Priya Sharma"
          style={{ width: "100%", marginTop: 6, fontFamily: "'IBM Plex Sans', sans-serif", fontSize: 14, background: C.panel, border: `1px solid ${C.line}`, borderRadius: 4, color: C.ink, padding: "10px 12px" }}
        />
      </div>
      <TextOrFile label="Job Description" value={candidate.jobDescription} onChange={(v) => onUpdate({ jobDescription: v })} rows={6} />
      <TextOrFile label="Candidate Resume" value={candidate.resumeText} onChange={(v) => onUpdate({ resumeText: v })} rows={6} />
      <TextOrFile label="Academic Transcript (optional)" value={candidate.academicText} onChange={(v) => onUpdate({ academicText: v })} rows={4} />

      <Btn primary disabled={!canParse || parsing} onClick={runParse}>
        {parsing ? "Reading documents…" : candidate.profile ? "Re-parse & continue" : "Parse & continue →"}
      </Btn>
      {err && <div style={{ color: AGENT_COLORS.skeptic, fontSize: 12, marginTop: 8 }}>{err}</div>}
    </div>
  );
}

/* ---------- PHASE 2: INTERVIEW ---------- */
function InterviewPhase({ candidate, onUpdate }) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [candidate.interviewLog, busy]);

  const profileSummary = candidate.profile
    ? `Skills: ${(candidate.profile.skills || []).join(", ")}. Experience: ${(candidate.profile.experience || []).join("; ")}. Education: ${(candidate.profile.education || []).join("; ")}.`
    : "No profile parsed.";

  const askNext = useCallback(
    async (log) => {
      setBusy(true);
      try {
        const questionsSoFar = log.filter((l) => l.role === "interviewer").length;
        const system =
          "You are a neutral, professional interviewer conducting a live job interview. Ask one thoughtful question at a time, adapting based on prior answers. Keep the ENTIRE interview short: aim for about 3-4 questions total covering technical ability, communication, motivation, and any concerns — do not pad it out with extra questions once you have enough signal. When you have gathered enough to evaluate the candidate well (almost always by question 3 or 4), thank them warmly to close the interview, then on its own final line output exactly: [[INTERVIEW_COMPLETE]]. Do not output that tag unless you are truly ending the interview. Never ask more than one question at once. No preamble, just speak directly to the candidate.";
        const transcriptText = log.map((l) => `${l.role === "interviewer" ? "Interviewer" : "Candidate"}: ${l.text}`).join("\n");
        const user = `Job description:\n${candidate.jobDescription}\n\nCandidate profile:\n${profileSummary}\n\nQuestions asked so far: ${questionsSoFar} (target total: 3-4)\n\nConversation so far:\n${transcriptText || "(interview has not started yet)"}\n\n${log.length === 0 ? "Begin the interview with your first question." : questionsSoFar >= 2 ? "You're near the target length — wrap up soon unless there's a genuine gap left to probe." : "Continue the interview."}`;
        const raw = await callClaude(system, user);
        const complete = raw.includes("[[INTERVIEW_COMPLETE]]");
        const clean = raw.replace("[[INTERVIEW_COMPLETE]]", "").trim();
        const newLog = [...log, { role: "interviewer", text: clean }];
        onUpdate({ interviewLog: newLog, interviewComplete: complete });
      } catch (e) {
        onUpdate({ interviewLog: [...log, { role: "interviewer", text: "(Connection issue — please try again.)" }] });
      } finally {
        setBusy(false);
      }
    },
    [candidate.jobDescription, profileSummary, onUpdate]
  );

  const start = () => askNext([]);

  const send = async () => {
    if (!draft.trim() || busy) return;
    const newLog = [...candidate.interviewLog, { role: "candidate", text: draft.trim() }];
    setDraft("");
    onUpdate({ interviewLog: newLog });
    await askNext(newLog);
  };

  const finishAndProceed = () => onUpdate({ phase: "assessment" });

  return (
    <div>
      <div style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 5, padding: "14px 16px", marginBottom: 14, height: 420, overflowY: "auto" }} ref={scrollRef}>
        {candidate.interviewLog.length === 0 && !busy && (
          <div style={{ color: C.muted, fontFamily: "'IBM Plex Mono', monospace", fontSize: 12.5 }}>The interviewer hasn't started yet.</div>
        )}
        {candidate.interviewLog.map((l, i) => (
          <div key={i} style={{ marginBottom: 14, display: "flex", flexDirection: "column", alignItems: l.role === "candidate" ? "flex-end" : "flex-start" }}>
            <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 10, color: C.muted, marginBottom: 3 }}>
              {l.role === "candidate" ? "YOU" : "INTERVIEWER"}
            </div>
            <div
              style={{
                maxWidth: "80%",
                background: l.role === "candidate" ? "#D9B15C22" : C.panelRaised,
                border: `1px solid ${l.role === "candidate" ? "#D9B15C55" : C.line}`,
                borderRadius: 6,
                padding: "10px 13px",
                fontSize: 14,
                lineHeight: 1.5,
              }}
            >
              {l.text}
            </div>
          </div>
        ))}
        {busy && <div style={{ color: C.muted, fontFamily: "'IBM Plex Mono', monospace", fontSize: 12 }}>Interviewer is typing…</div>}
      </div>

      {candidate.interviewLog.length === 0 && (
        <Btn primary onClick={start} disabled={busy}>
          Start interview
        </Btn>
      )}

      {candidate.interviewLog.length > 0 && !candidate.interviewComplete && (
        <div style={{ display: "flex", gap: 8 }}>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            rows={2}
            placeholder="Type your answer…"
            style={{ flex: 1, fontFamily: "'IBM Plex Sans', sans-serif", fontSize: 14, background: C.panel, border: `1px solid ${C.line}`, borderRadius: 4, color: C.ink, padding: 10, resize: "none" }}
          />
          <Btn primary onClick={send} disabled={busy || !draft.trim()}>
            Send
          </Btn>
        </div>
      )}

      {candidate.interviewComplete && (
        <div>
          <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 11.5, color: "#D9B15C", marginBottom: 10 }}>
            ● Interviewer has concluded the interview.
          </div>
          <Btn primary onClick={finishAndProceed}>
            Send to panel for evaluation →
          </Btn>
        </div>
      )}
    </div>
  );
}

/* ---------- PHASE 3: INDEPENDENT ASSESSMENT ---------- */
function buildTranscriptText(candidate) {
  return candidate.interviewLog.map((l) => `${l.role === "interviewer" ? "Interviewer" : "Candidate"}: ${l.text}`).join("\n");
}
function profileText(candidate) {
  const p = candidate.profile || {};
  return `Skills: ${(p.skills || []).join(", ") || "Not stated"}\nExperience: ${(p.experience || []).join("; ") || "Not stated"}\nEducation: ${(p.education || []).join("; ") || "Not stated"}\nProjects: ${(p.projects || []).join("; ") || "Not stated"}\nAcademic record: ${p.academic_record || "Not stated"}\nOther notable facts: ${(p.notable_facts || []).join("; ") || "Not stated"}`;
}

function AssessmentPhase({ candidate, onUpdate }) {
  const [running, setRunning] = useState(false);
  const complete = AGENTS.every((a) => candidate.assessments[a.id]);

  const runAll = async () => {
    setRunning(true);
    const results = { ...candidate.assessments };
    for (const agent of AGENTS) {
      const system = `You are the ${agent.name} on a hiring interview panel. ${agent.brief}\n\nRules:\n- Every claim you make must point to a specific quote or fact from the materials provided — never give an unexplained opinion.\n- If there isn't enough information to judge something, explicitly say so — do not invent or guess.\n- You have NOT seen any other panelist's opinion. Form your own independent view.\n- Respond as JSON: {"stance": "positive|negative|mixed|insufficient", "summary": "1-2 sentence summary", "points": [{"claim": "...", "evidence": "exact quote or fact, or empty string if insufficient", "insufficient": false}]}`;
      const user = `Job description:\n${candidate.jobDescription}\n\nCandidate profile:\n${profileText(candidate)}\n\nInterview transcript:\n${buildTranscriptText(candidate)}`;
      const result = await callClaudeJSON(system, user);
      results[agent.id] = result;
      onUpdate({ assessments: { ...results } });
    }
    setRunning(false);
  };

  return (
    <div>
      {!complete && (
        <Btn primary onClick={runAll} disabled={running}>
          {running ? "Panel is reviewing independently…" : "Run independent assessments"}
        </Btn>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginTop: 18 }}>
        {AGENTS.map((agent) => {
          const r = candidate.assessments[agent.id];
          return (
            <div key={agent.id} style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 5, padding: 14, minHeight: 80 }}>
              <AgentTag agentId={agent.id} sub={r?.stance} />
              {!r && running && <div style={{ fontSize: 12, color: C.muted, fontFamily: "'IBM Plex Mono', monospace" }}>thinking…</div>}
              {!r && !running && <div style={{ fontSize: 12, color: C.muted }}>Not yet reviewed.</div>}
              {r && !r._parseError && (
                <>
                  <div style={{ fontSize: 13, color: C.inkDim, marginBottom: 8, fontStyle: "italic" }}>{r.summary}</div>
                  {(r.points || []).map((pt, i) => (
                    <EvidenceCard key={i} claim={pt.claim} evidence={pt.evidence} insufficient={pt.insufficient} color={AGENT_COLORS[agent.id]} />
                  ))}
                </>
              )}
              {r && r._parseError && <div style={{ fontSize: 12, color: C.muted }}>{r._raw}</div>}
            </div>
          );
        })}
      </div>

      {complete && (
        <div style={{ marginTop: 20 }}>
          <Btn primary onClick={() => onUpdate({ phase: "debate" })}>
            Proceed to debate →
          </Btn>
        </div>
      )}
    </div>
  );
}

/* ---------- PHASE 4: DEBATE ---------- */
function DebatePhase({ candidate, onUpdate }) {
  const [running, setRunning] = useState(false);
  const [roundsInput, setRoundsInput] = useState(candidate.debateRounds || 5);
  const scrollRef = useRef(null);
  const maxRoundReached = candidate.debate.length ? Math.max(...candidate.debate.map((d) => d.round)) : 0;
  const debateDone = maxRoundReached >= candidate.debateRounds && candidate.debate.length > 0;

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [candidate.debate]);

  const opinionsText = (upToRound) => {
    const lines = [];
    AGENTS.forEach((a) => {
      const asmt = candidate.assessments[a.id];
      if (asmt) lines.push(`[Independent] ${a.name} (${asmt.stance}): ${asmt.summary}`);
    });
    candidate.debate
      .filter((d) => d.round < upToRound || (d.round === upToRound))
      .forEach((d) => {
        lines.push(`[Round ${d.round}] ${AGENT_MAP[d.agentId].name} → responding to ${AGENT_MAP[d.responds_to]?.name || d.responds_to}: ${d.statement}${d.opinion_changed ? ` (NOTE: this panelist's opinion just shifted — ${d.shift_explanation})` : ""}`);
      });
    return lines.join("\n");
  };

  const runRounds = async () => {
    setRunning(true);
    onUpdate({ debateRounds: roundsInput });
    let localDebate = [...candidate.debate];
    const startRound = maxRoundReached + 1;
    for (let round = startRound; round <= roundsInput; round++) {
      for (const agent of AGENTS) {
        const others = AGENTS.filter((a) => a.id !== agent.id).map((a) => a.name).join(", ");
        const system = `You are the ${agent.name} on a hiring interview panel, in a live debate with the other panelists (${others}) about this candidate. ${agent.brief}\n\nRules:\n- You must directly engage with a SPECIFIC point made by one other named panelist — agree with it, disagree with it, or try to change their mind. Name them.\n- Ground everything in evidence (quotes/facts), not vague opinion.\n- If a specific point from another panelist genuinely changes your own stance, say so honestly — this is important, don't fake consistency.\n- Respond as JSON: {"responds_to": "exact agent name you're engaging with", "statement": "your response, 2-4 sentences", "opinion_changed": true or false, "shift_explanation": "why it changed, or empty string", "current_stance": "positive|negative|mixed"}`;
        const user = `Job description:\n${candidate.jobDescription}\n\nCandidate profile:\n${profileText(candidate)}\n\nInterview transcript:\n${buildTranscriptText(candidate)}\n\nAll opinions expressed so far:\n${opinionsText(round)}\n\nIt is now your turn to speak in round ${round}.`;
        const result = await callClaudeJSON(system, user);
        const entry = {
          round,
          agentId: agent.id,
          responds_to: AGENTS.find((a) => a.name === result.responds_to)?.id || null,
          statement: result.statement || result._raw || "",
          opinion_changed: !!result.opinion_changed,
          shift_explanation: result.shift_explanation || "",
        };
        localDebate = [...localDebate, entry];
        onUpdate({ debate: localDebate });
      }
    }
    setRunning(false);
  };

  return (
    <div>
      {candidate.debate.length === 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
          <Eyebrow>Rounds</Eyebrow>
          <select
            value={roundsInput}
            onChange={(e) => setRoundsInput(Number(e.target.value))}
            style={{ background: C.panel, color: "#D9B15C", border: `1px solid ${C.line}`, fontFamily: "'IBM Plex Mono', monospace", fontSize: 12, padding: "4px 8px", borderRadius: 3 }}
          >
            {[3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </div>
      )}

      <div ref={scrollRef} style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 5, padding: 16, maxHeight: 460, overflowY: "auto", marginBottom: 16 }}>
        {candidate.debate.length === 0 && !running && <div style={{ color: C.muted, fontFamily: "'IBM Plex Mono', monospace", fontSize: 12 }}>Debate hasn't started.</div>}
        {(() => {
          let lastRound = 0;
          return candidate.debate.map((d, i) => {
            const showDivider = d.round !== lastRound;
            lastRound = d.round;
            return (
              <React.Fragment key={i}>
                {showDivider && (
                  <div style={{ display: "flex", alignItems: "center", gap: 10, margin: i === 0 ? "0 0 12px" : "18px 0 12px" }}>
                    <div style={{ flex: 1, height: 1, background: C.line }} />
                    <Eyebrow>Round {d.round}</Eyebrow>
                    <div style={{ flex: 1, height: 1, background: C.line }} />
                  </div>
                )}
                <div style={{ marginBottom: 14 }}>
                  <AgentTag agentId={d.agentId} sub={d.responds_to ? `→ ${AGENT_MAP[d.responds_to]?.name}` : null} />
                  <div style={{ fontSize: 14, lineHeight: 1.5, color: C.ink }}>{d.statement}</div>
                  {d.opinion_changed && (
                    <div style={{ marginTop: 6, display: "inline-block", background: "#D9B15C1A", border: "1px solid #D9B15C66", borderRadius: 3, padding: "4px 8px", fontFamily: "'IBM Plex Mono', monospace", fontSize: 10.5, color: "#D9B15C" }}>
                      ⟲ OPINION SHIFTED — {d.shift_explanation}
                    </div>
                  )}
                </div>
              </React.Fragment>
            );
          });
        })()}
        {running && <div style={{ color: C.muted, fontFamily: "'IBM Plex Mono', monospace", fontSize: 12 }}>Panel is debating…</div>}
      </div>

      {!debateDone && (
        <Btn primary onClick={runRounds} disabled={running}>
          {running ? "Debating…" : candidate.debate.length ? "Continue debate" : "Start debate"}
        </Btn>
      )}
      {debateDone && (
        <Btn primary onClick={() => onUpdate({ phase: "final" })}>
          Proceed to final decision →
        </Btn>
      )}
    </div>
  );
}

/* ---------- PHASE 5: FINAL DECISION (evidence round + judge) ---------- */
function FinalPhase({ candidate, onUpdate }) {
  const [running, setRunning] = useState(false);
  const evidenceComplete = AGENTS.every((a) => candidate.finalEvidence[a.id]);

  const runFinalRound = async () => {
    setRunning(true);
    const results = { ...candidate.finalEvidence };
    for (const agent of AGENTS) {
      const system = `You are the ${agent.name} on a hiring interview panel. The debate is over. This is the FINAL round: give at most 3 closing points about this candidate. Each point must be pure evidence and reasoning only — no emotional language, no rhetoric, no restating your general opinion. Just: what fact/quote, and what it reasonably implies.\n\nRespond as JSON: {"points": [{"point": "the factual claim and its implication", "evidence": "exact quote or fact"}]}`;
      const user = `Job description:\n${candidate.jobDescription}\n\nCandidate profile:\n${profileText(candidate)}\n\nInterview transcript:\n${buildTranscriptText(candidate)}\n\nYour independent assessment was: ${JSON.stringify(candidate.assessments[agent.id])}`;
      const result = await callClaudeJSON(system, user);
      results[agent.id] = result;
      onUpdate({ finalEvidence: { ...results } });
    }
    setRunning(false);
  };

  const runJudge = async () => {
    setRunning(true);
    try {
      const system =
        "You are the Judge — a neutral panel member who does not act on emotion, persuasion, or tone. You decide ONLY based on the evidence-based closing points each panelist submitted. Weigh how much each point should matter to the hiring decision, then render a verdict with clear reasoning tied to that weighing. Respond as JSON: {\"verdict\": \"Select\" or \"Reject\" or \"Conditional\", \"confidence\": \"Low\" or \"Medium\" or \"High\" or \"Very High\", \"reasoning\": \"clear explanation of why, tied to the weighted evidence\", \"weighted_points\": [{\"agent\": \"...\", \"point\": \"...\", \"weight\": \"High\" or \"Medium\" or \"Low\", \"why_this_weight\": \"...\"}]}";
      const evidenceText = AGENTS.map((a) => `${a.name}:\n${(candidate.finalEvidence[a.id]?.points || []).map((p) => `- ${p.point} (evidence: "${p.evidence}")`).join("\n")}`).join("\n\n");
      const user = `Job description:\n${candidate.jobDescription}\n\nFinal evidence-only points from each panelist:\n${evidenceText}`;
      const result = await callClaudeJSON(system, user);
      onUpdate({ judge: result, phase: "report" });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div>
      {!evidenceComplete && (
        <Btn primary onClick={runFinalRound} disabled={running}>
          {running ? "Collecting final evidence…" : "Run final evidence-only round"}
        </Btn>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginTop: 16, marginBottom: 20 }}>
        {AGENTS.map((agent) => {
          const r = candidate.finalEvidence[agent.id];
          return (
            <div key={agent.id} style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 5, padding: 14 }}>
              <AgentTag agentId={agent.id} />
              {r && !r._parseError && (r.points || []).map((p, i) => <EvidenceCard key={i} claim={p.point} evidence={p.evidence} color={AGENT_COLORS[agent.id]} />)}
              {!r && <div style={{ fontSize: 12, color: C.muted }}>Awaiting final point.</div>}
            </div>
          );
        })}
      </div>

      {evidenceComplete && !candidate.judge && (
        <Btn primary onClick={runJudge} disabled={running}>
          {running ? "Judge is weighing the evidence…" : "Render verdict →"}
        </Btn>
      )}

      {candidate.judge && (
        <div style={{ background: C.panel, border: `1px solid ${AGENT_COLORS.judge}66`, borderRadius: 6, padding: 18, marginTop: 6 }}>
          <AgentTag agentId="judge" />
          <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 20, fontWeight: 700, color: AGENT_COLORS.judge, margin: "6px 0" }}>
            {candidate.judge.verdict} — confidence: {candidate.judge.confidence}
          </div>
          <div style={{ fontSize: 14, lineHeight: 1.55, marginBottom: 12 }}>{candidate.judge.reasoning}</div>
          {(candidate.judge.weighted_points || []).map((w, i) => (
            <div key={i} style={{ fontSize: 12.5, color: C.inkDim, marginBottom: 6, borderLeft: `2px solid ${C.line}`, paddingLeft: 8 }}>
              <b style={{ color: C.ink }}>[{w.weight} weight]</b> {w.agent}: {w.point} — <i>{w.why_this_weight}</i>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- PHASE 6: REPORT ---------- */
function ReportPhase({ candidate, onUpdate }) {
  const [loading, setLoading] = useState(false);
  const generated = useRef(!!candidate.report);
  const report = candidate.report;

  const generate = useCallback(async () => {
    setLoading(true);
    try {
      const system =
        'Synthesize a short, honest report for the candidate to help them improve for future interviews, based on the full panel debate and the Judge verdict. Respond as JSON: {"recommendation": "...", "confidence": "...", "strengths": ["..."], "concerns": ["..."], "unresolved_disagreements": ["points where panelists never fully aligned, even after debate"]}';
      const debateText = candidate.debate.map((d) => `[R${d.round}] ${AGENT_MAP[d.agentId].name}: ${d.statement}${d.opinion_changed ? " (shifted)" : ""}`).join("\n");
      const user = `Judge verdict: ${candidate.judge?.verdict}, confidence: ${candidate.judge?.confidence}\nJudge reasoning: ${candidate.judge?.reasoning}\n\nFull debate:\n${debateText}`;
      const result = await callClaudeJSON(system, user);
      onUpdate({ report: result, phase: "done" });
    } finally {
      setLoading(false);
    }
  }, [candidate, onUpdate]);

  useEffect(() => {
    if (!generated.current && candidate.judge) {
      generated.current = true;
      generate();
    }
  }, [candidate.judge, generate]);

  if (loading || !report) {
    return <div style={{ color: C.muted, fontFamily: "'IBM Plex Mono', monospace", fontSize: 12.5 }}>Compiling final report…</div>;
  }

  return (
    <div>
      <div style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 6, padding: 22 }}>
        <Eyebrow color="#D9B15C">Final Recommendation</Eyebrow>
        <div style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 26, fontWeight: 700, margin: "6px 0 14px" }}>
          {report.recommendation}
        </div>
        <div style={{ fontFamily: "'IBM Plex Mono', monospace", fontSize: 12, color: C.inkDim, marginBottom: 18 }}>
          Confidence: <span style={{ color: "#D9B15C" }}>{report.confidence}</span>
        </div>

        <Eyebrow color={AGENT_COLORS.culture}>Strengths</Eyebrow>
        <ul style={{ margin: "8px 0 18px", paddingLeft: 20 }}>
          {(report.strengths || []).map((s, i) => (
            <li key={i} style={{ fontSize: 13.5, marginBottom: 5, lineHeight: 1.5 }}>{s}</li>
          ))}
        </ul>

        <Eyebrow color={AGENT_COLORS.skeptic}>Concerns</Eyebrow>
        <ul style={{ margin: "8px 0 18px", paddingLeft: 20 }}>
          {(report.concerns || []).map((s, i) => (
            <li key={i} style={{ fontSize: 13.5, marginBottom: 5, lineHeight: 1.5 }}>{s}</li>
          ))}
        </ul>

        <Eyebrow color={AGENT_COLORS.hiring_manager}>Unresolved Disagreements</Eyebrow>
        <ul style={{ margin: "8px 0 4px", paddingLeft: 20 }}>
          {(report.unresolved_disagreements || []).length === 0 && <li style={{ fontSize: 13.5, color: C.inkDim }}>None — the panel converged.</li>}
          {(report.unresolved_disagreements || []).map((s, i) => (
            <li key={i} style={{ fontSize: 13.5, marginBottom: 5, lineHeight: 1.5 }}>{s}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
