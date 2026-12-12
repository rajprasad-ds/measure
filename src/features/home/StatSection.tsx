import { useMemo } from "react";
import type { AttemptRecord, SessionRecord } from "../../database";
import type { SyllabusChapter } from "../../syllabus";
import {
  getRecentAccuracy,
  getRecentAvgTimePerQuestion,
  getSyllabusCoverage,
  getSubjectTargets,
  getStreak,
  getLocalDateKey,
  type SubjectTarget,
} from "../../lib/homeStats";

const SUBJECT_COLORS: Record<string, string> = {
  physics: "#ff2d6f",
  chemistry: "#a6f600",
  maths: "#00e5d4",
};

const SUBJECT_ORDER = ["maths", "physics", "chemistry"];

const SUBJECT_LABELS: Record<string, string> = {
  maths: "Maths",
  physics: "Physics",
  chemistry: "Chemistry",
};

const RING_RADII = [62.5, 45.5, 28.5];
const RING_STROKE = 15;
const RING_VIEWBOX = "0 0 140 140";
const RING_CENTER = 70;

type Props = {
  sessions: SessionRecord[];
  attempts: AttemptRecord[];
  chapters: SyllabusChapter[];
  chapterThresholds: Record<string, number>;
  dayOffDates: Set<string>;
  now: number;
  totalQuestionsPracticed: number;
  factsCount: number;
};

function formatTime(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60);
  return `${minutes}m ${String(remainingSeconds).padStart(2, "0")}s`;
}

function ringProgress(target: SubjectTarget, dayOff: boolean): number {
  if (dayOff) return 0;
  if (target.yesterdayCount === 0) return target.todayCount >= 1 ? 1 : 0;
  return target.todayCount / target.yesterdayCount;
}

function isRingIdle(target: SubjectTarget, dayOff: boolean): boolean {
  return dayOff || (target.yesterdayCount === 0 && target.todayCount < 1);
}

export default function StatSection({
  sessions,
  attempts,
  chapters,
  chapterThresholds,
  dayOffDates,
  now,
  totalQuestionsPracticed,
  factsCount,
}: Props) {
  const todayKey = getLocalDateKey(new Date(now));

  const accuracy = getRecentAccuracy(sessions, now);
  const avgTime = getRecentAvgTimePerQuestion(sessions, now);
  const coverage = getSyllabusCoverage(sessions, chapters, chapterThresholds, attempts);

  const subjectIdToName = useMemo(() => {
    const map: Record<string, string> = {};
    for (const sid of SUBJECT_ORDER) {
      map[sid] = SUBJECT_LABELS[sid];
    }
    return map;
  }, []);

  const targets = useMemo(
    () => getSubjectTargets(sessions, now, subjectIdToName, dayOffDates, attempts),
    [sessions, now, subjectIdToName, dayOffDates, attempts],
  );

  const streak = useMemo(
    () => getStreak(sessions, subjectIdToName, dayOffDates, now, attempts),
    [sessions, subjectIdToName, dayOffDates, now, attempts],
  );

  const dayOff = dayOffDates.has(todayKey);

  const nil = accuracy.value === null;
  const avgTimeNil = avgTime.value === null;
  const lowData = !nil && accuracy.lowData;
  const coveragePct = Math.round(coverage.percentage);

  const caption = nil
    ? "No practice or question revision in last 7 days"
    : lowData
      ? `Low data, based on ${accuracy.totalAttempts} questions`
      : "Accuracy and time: last 7 days, recent sessions count more";

  const streakLabel =
    dayOff
      ? "Paused"
      : streak.count === 0
        ? "None yet"
        : streak.count === 1
          ? "1 day"
          : `${streak.count} days`;

  const ringsHtml = targets.map((target, index) => {
    const color = SUBJECT_COLORS[target.subjectId];
    const letter = index === 0 ? "M" : index === 1 ? "P" : "C";
    const radius = RING_RADII[index];
    const circumference = 2 * Math.PI * radius;
    const progress = ringProgress(target, dayOff);
    const idle = isRingIdle(target, dayOff);
    const arc = Math.min(1, progress);

    const trackFill = idle ? "#2c2c2e" : color;
    const letterFill = idle ? "#9a9aa0" : "#111";
    const trackOpacity = idle ? "1" : ".22";

    let arcs = "";
    const ringArc = (stroke: string, arcProgress: number, opacity = "1") => {
      const targetOffset = circumference * (1 - arcProgress);
      return `<circle class="measure-ring-arc" cx="${RING_CENTER}" cy="${RING_CENTER}" r="${radius}" fill="none" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="${RING_STROKE}" stroke-linecap="round" stroke-dasharray="${circumference}" style="--measure-ring-circumference:${circumference};--measure-ring-offset:${targetOffset}" transform="rotate(-90 ${RING_CENTER} ${RING_CENTER})" />`;
    };
    if (!idle && arc > 0) {
      arcs += ringArc(color, arc);
    }
    if (progress > 1) {
      arcs += ringArc("#fff", Math.min(1, progress - 1), ".45");
    }

    return `
      <circle cx="${RING_CENTER}" cy="${RING_CENTER}" r="${radius}" fill="none" stroke="${trackFill}" stroke-opacity="${trackOpacity}" stroke-width="${RING_STROKE}" />
      ${arcs}
      <text x="${RING_CENTER}" y="${RING_CENTER - radius + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="${letterFill}">${letter}</text>
    `;
  });

  const subjectRows = targets.map((target, _index) => {
    const color = SUBJECT_COLORS[target.subjectId];
    const idle = isRingIdle(target, dayOff);
    const met = target.todayCount >= target.yesterdayCount && target.yesterdayCount > 0;

    let status: string;
    let muted: string;

    if (dayOff) {
      status = `${target.yesterdayCount} next working day`;
      muted = `Yesterday ${target.yesterdayCount}`;
    } else if (target.yesterdayCount === 0) {
      status = target.todayCount >= 1 ? "✓ Target met" : "Not yet";
      muted = "Any practice keeps your streak";
    } else if (met) {
      status = "✓ Target met";
      muted = `${target.todayCount} of ${target.yesterdayCount} today, yesterday ${target.yesterdayCount}`;
    } else {
      status = `${target.yesterdayCount - target.todayCount} to go`;
      muted = `${target.todayCount} of ${target.yesterdayCount} today, yesterday ${target.yesterdayCount}`;
    }

    const statusColor = idle ? "#9a9aa0" : color;

    return (
      <div
        key={target.subjectId}
        className="measure-subject-row"
      >
        <span className="measure-subject-name">{SUBJECT_LABELS[target.subjectId]}</span>
        <span className="measure-subject-status" style={{ color: statusColor }}>
          {status}
        </span>
        <span className="measure-subject-muted">{muted}</span>
      </div>
    );
  });

  return (
    <section className="measure-stat-section" aria-label="Practice overview">
      <div className="measure-stat-card">
        <div className="measure-target-row">
          <div className="measure-target-list">
            {subjectRows}
          </div>
          <svg
            className="measure-rings"
            viewBox={RING_VIEWBOX}
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: ringsHtml.join("") }}
          />
        </div>

        <div className="measure-chip-row">
          <div className={`measure-chip ${nil || lowData ? "measure-chip-muted" : ""}`}>
            <b>{nil ? "–" : Math.round(accuracy.value!)}%</b>
            <span>Accuracy</span>
          </div>
          <div className={`measure-chip ${avgTimeNil ? "measure-chip-muted" : ""}`}>
            <b>{avgTimeNil ? "–" : formatTime(avgTime.value!)}</b>
            <span>Avg time</span>
          </div>
          <div className="measure-chip">
            <b>{coveragePct}%</b>
            <span>Coverage</span>
          </div>
          <div className={`measure-chip ${dayOff || streak.count === 0 ? "measure-chip-muted" : ""}`}>
            <b>{streakLabel}</b>
            <span>Streak</span>
          </div>
        </div>

        <p className="measure-caption">{caption}</p>
      </div>

      <p className="measure-ref">
        {totalQuestionsPracticed.toLocaleString()} questions practiced or revised
        {factsCount > 0 && (
          <>
            <br />
            {factsCount.toLocaleString()} facts saved
          </>
        )}
      </p>
    </section>
  );
}