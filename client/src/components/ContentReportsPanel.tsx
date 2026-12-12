import { useEffect, useMemo, useState } from "react";
import { api, type ContentReport, type ContentReportStatus } from "../api";
import { CONTENT_REPORT_REASONS, CONTENT_REPORT_STATUSES } from "../constants";

type Props = {
  openReportCount: number;
  onOpenReportCountChange: (count: number) => void;
};

const REASON_LABELS: Record<string, string> = Object.fromEntries(
  CONTENT_REPORT_REASONS.map((reason) => [reason.id, reason.label])
);

const STATUS_LABELS: Record<string, string> = Object.fromEntries(
  CONTENT_REPORT_STATUSES.map((status) => [status.id, status.label])
);

// Timestamps come as ISO strings, or as "YYYY-MM-DD HH:MM:SS" in UTC from older SQLite rows.
function formatDate(value: string | null): string {
  if (!value) return "";
  const hasZone = /([zZ]|[+-]\d\d(:?\d\d)?)$/.test(value);
  const date = new Date(hasZone ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return date.toLocaleDateString(navigator.language, { year: "numeric", month: "short", day: "numeric" });
}

// Learner reports, one card per exercise. The status tabs filter the list; each card moves
// its exercise to another status, which takes it out of the list on screen.
export function ContentReportsPanel({ openReportCount, onOpenReportCountChange }: Props) {
  const [status, setStatus] = useState<ContentReportStatus>("open");
  const [language, setLanguage] = useState("");
  const [reports, setReports] = useState<ContentReport[] | null>(null);
  const [error, setError] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    setReports(null);
    setError("");
    api.getContentReports(status)
      .then((result) => { if (!cancelled) setReports(result.reports); })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load reports.");
      });
    return () => { cancelled = true; };
  }, [status]);

  const languages = useMemo(
    () => [...new Set((reports || []).map((report) => report.language))].sort(),
    [reports]
  );
  const visible = (reports || []).filter((report) => !language || report.language === language);

  async function moveTo(report: ContentReport, next: ContentReportStatus) {
    const key = `${report.language}/${report.itemId}`;
    setBusyKey(key);
    setMessage("");
    setError("");
    try {
      const result = await api.updateContentReportStatus({
        language: report.language,
        itemId: report.itemId,
        status: next
      });
      onOpenReportCountChange(result.openCount);
      setReports((current) => (current || []).filter(
        (entry) => entry.language !== report.language || entry.itemId !== report.itemId
      ));
      setMessage(`${report.itemId} moved to ${STATUS_LABELS[next].toLowerCase()}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Couldn't update the report.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section className="panel content-reports">
      <div className="section-heading">
        <div>
          <h2>Learner reports</h2>
          <p className="subtitle">
            Exercises learners reported from a session. Set each one to in progress while you
            look at it, resolved once the content is fixed, or dismissed if nothing is wrong. A
            new report on a resolved or dismissed exercise opens it again.
          </p>
        </div>
      </div>

      <div className="content-reports-filters">
        <div className="content-reports-status" role="tablist" aria-label="Report status">
          {CONTENT_REPORT_STATUSES.map((option) => (
            <button
              key={option.id}
              type="button"
              role="tab"
              aria-selected={status === option.id}
              className={`report-status-tab${status === option.id ? " active" : ""}`}
              onClick={() => { setStatus(option.id); setMessage(""); }}
            >
              {option.label}
              {option.id === "open" && openReportCount > 0 ? (
                <span className="report-status-count">{openReportCount}</span>
              ) : null}
            </button>
          ))}
        </div>
        <select
          value={language}
          onChange={(event) => setLanguage(event.target.value)}
          aria-label="Filter by course"
        >
          <option value="">All courses</option>
          {languages.map((id) => <option key={id} value={id}>{id}</option>)}
        </select>
      </div>

      {message ? <div className="status">{message}</div> : null}
      {error ? <p className="error-text">{error}</p> : null}
      {!reports && !error ? <p className="subtitle">Loading reports…</p> : null}
      {reports && !visible.length ? (
        <p className="subtitle">No {STATUS_LABELS[status].toLowerCase()} reports.</p>
      ) : null}

      <div className="contribution-list">
        {visible.map((report) => {
          const key = `${report.language}/${report.itemId}`;
          return (
            <article key={key} className="setup-preview contribution-card content-report-card">
              <div className="content-report-head">
                <div>
                  <code className="content-report-id">{report.itemId}</code>
                  <p className="subtitle">
                    {[report.language, report.category, report.level.toUpperCase(), report.exerciseType]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <span className={`content-report-status status-${report.status}`}>
                  {STATUS_LABELS[report.status] || report.status}
                </span>
              </div>

              {report.missing ? (
                <p className="error-text">This exercise is no longer in the content.</p>
              ) : (
                <dl className="content-report-item">
                  <dt>Prompt</dt>
                  <dd>{report.prompt}</dd>
                  <dt>Answer</dt>
                  <dd>{report.correctAnswer}</dd>
                  {report.acceptedAnswers.length ? (
                    <>
                      <dt>Also accepted</dt>
                      <dd>{report.acceptedAnswers.join(" · ")}</dd>
                    </>
                  ) : null}
                  {report.translation ? (
                    <>
                      <dt>Translation</dt>
                      <dd>{report.translation}</dd>
                    </>
                  ) : null}
                </dl>
              )}

              <div className="content-report-reasons">
                {Object.entries(report.reasons).map(([reason, count]) => (
                  <span key={reason} className="content-report-reason">
                    {REASON_LABELS[reason] || reason}
                    {count && count > 1 ? <strong> ×{count}</strong> : null}
                  </span>
                ))}
              </div>

              {report.comments.length ? (
                <ul className="content-report-comments">
                  {report.comments.map((comment, index) => (
                    <li key={index}>
                      “{comment.text}”
                      <span className="subtitle"> — {formatDate(comment.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              <p className="subtitle">
                {report.reports === 1 ? "1 learner" : `${report.reports} learners`}
                {" · last reported "}
                {formatDate(report.lastReportedAt)}
                {report.resolvedAt ? ` · ${STATUS_LABELS[report.status].toLowerCase()} ${formatDate(report.resolvedAt)}` : ""}
              </p>

              <div className="hero-actions">
                {CONTENT_REPORT_STATUSES.filter((option) => option.id !== report.status).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={option.id === "resolved" ? "primary-button" : "ghost-button"}
                    disabled={busyKey === key}
                    onClick={() => moveTo(report, option.id)}
                  >
                    {option.id === "open" ? "Reopen" : `Mark ${option.label.toLowerCase()}`}
                  </button>
                ))}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
