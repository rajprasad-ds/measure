import { useEffect, useMemo, useRef, useState } from "react";
import type { AttemptRecord, SessionRecord } from "../../database";
import { getLocalDateKey, getPracticeActivity } from "../../lib/homeStats";
import MainNavigation, { type NavigationTab } from "../navigation/MainNavigation";

type Props = {
  sessions: SessionRecord[];
  attempts: AttemptRecord[];
  now: number;
  onNavigate: (tab: NavigationTab) => void;
};

function formatDay(dateKey: string): string {
  return new Date(`${dateKey}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function getActivityLevel(count: number): number {
  if (count === 0) return 0;
  if (count <= 2) return 1;
  if (count <= 5) return 2;
  if (count <= 9) return 3;
  return 4;
}

export default function StreakScreen({ sessions, attempts, now, onNavigate }: Props) {
  const activity = useMemo(
    () => getPracticeActivity(sessions, attempts, now),
    [sessions, attempts, now],
  );
  const todayKey = getLocalDateKey(new Date(now));
  const [selectedDate, setSelectedDate] = useState(todayKey);
  const calendarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (calendarRef.current) {
      calendarRef.current.scrollLeft = calendarRef.current.scrollWidth;
    }
  }, []);

  const leadingDays = (new Date(`${activity.days[0].dateKey}T12:00:00`).getDay() + 6) % 7;
  const cells: Array<(typeof activity.days)[number] | null> = [
    ...Array.from({ length: leadingDays }, () => null),
    ...activity.days,
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const weeks = Array.from({ length: cells.length / 7 }, (_, weekIndex) =>
    cells.slice(weekIndex * 7, weekIndex * 7 + 7),
  );
  const monthLabels = weeks.map((week) => {
    const firstOfMonth = week.find((day) => day && Number(day.dateKey.slice(-2)) === 1);
    return firstOfMonth
      ? new Date(`${firstOfMonth.dateKey}T12:00:00`).toLocaleDateString(undefined, { month: "short" })
      : "";
  });
  const selectedDay = activity.days.find((day) => day.dateKey === selectedDate);
  const selectedCount = selectedDay?.questionCount ?? 0;
  const hasTodayActivity = activity.days.at(-1)?.questionCount !== 0;

  return (
    <main className="cards-shell streak-shell">
      <header className="cards-header app-page-heading">
        <div>
          <h1>Practice streak</h1>
        </div>
      </header>

      <section className="streak-summary" aria-label="Practice streak summary">
        <div className="streak-current">
          <span className="streak-flame" aria-hidden="true">✦</span>
          <div>
            <p className="streak-overline">CURRENT RUN</p>
            <p className="streak-current-value">
              <strong>{activity.currentStreak}</strong>
              <span>{activity.currentStreak === 1 ? "day" : "days"}</span>
            </p>
            <p className="streak-current-note">
              {hasTodayActivity
                ? "You showed up today. Keep it going."
                : activity.currentStreak > 0
                  ? "One practice today keeps it alive."
                  : "Start a new run with one question today."}
            </p>
          </div>
        </div>
        <div className="streak-metrics">
          <div><strong>{activity.longestStreak}</strong><span>Best run</span></div>
          <div><strong>{activity.activeDays}</strong><span>Active · 5 mo</span></div>
          <div><strong>{activity.totalQuestions.toLocaleString()}</strong><span>Questions · 5 mo</span></div>
        </div>
      </section>

      <section className="streak-calendar-card" aria-labelledby="streak-calendar-title">
        <div className="streak-calendar-heading">
          <div>
            <p className="streak-overline">THE BIG PICTURE</p>
            <h2 id="streak-calendar-title">Last 5 months</h2>
          </div>
          <span>{activity.activeDays} active days</span>
        </div>

        <div className="streak-calendar-scroll" ref={calendarRef}>
          <div className="streak-calendar">
            <div className="streak-weekdays" aria-hidden="true">
              <span />
              <span>Tue</span>
              <span />
              <span>Thu</span>
              <span />
              <span>Sat</span>
              <span />
            </div>
            <div className="streak-calendar-content">
              <div
                className="streak-month-labels"
                aria-hidden="true"
                style={{ gridTemplateColumns: `repeat(${weeks.length}, 11px)` }}
              >
                {monthLabels.map((label, index) => <span key={index}>{label}</span>)}
              </div>
              <div className="streak-calendar-grid" role="group" aria-label="Daily questions practiced in the last 5 months">
                {weeks.flatMap((week, weekIndex) =>
                  week.map((day, weekdayIndex) => {
                    if (!day) {
                      return <span key={`blank-${weekIndex}-${weekdayIndex}`} aria-hidden="true" />;
                    }
                    const count = day.questionCount;
                    return (
                      <button
                        key={day.dateKey}
                        type="button"
                        className={`streak-day level-${getActivityLevel(count)}${day.dateKey === selectedDate ? " is-selected" : ""}`}
                        aria-label={`${formatDay(day.dateKey)}: ${count} ${count === 1 ? "question" : "questions"} practiced`}
                        aria-pressed={day.dateKey === selectedDate}
                        title={`${formatDay(day.dateKey)} · ${count} ${count === 1 ? "question" : "questions"}`}
                        onClick={() => setSelectedDate(day.dateKey)}
                      />
                    );
                  }),
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="streak-day-detail" aria-live="polite">
          <strong>{selectedDate === todayKey ? "Today" : formatDay(selectedDate)}</strong>
          <span>
            {selectedCount > 0
              ? `${selectedCount} ${selectedCount === 1 ? "question" : "questions"} practiced`
              : selectedDate === todayKey
                ? "No practice recorded yet"
                : "A quiet day"}
          </span>
        </div>

        <div className="streak-legend" aria-label="Activity intensity scale">
          <span>Less</span>
          {Array.from({ length: 5 }, (_, level) => (
            <span key={level} className={`streak-legend-cell level-${level}`} aria-hidden="true" />
          ))}
          <span>More</span>
        </div>
        {activity.totalQuestions === 0 && (
          <p className="streak-empty">Your first completed practice session will light up the calendar.</p>
        )}
      </section>

      <p className="streak-footnote">
        Each square counts completed practice and question-review attempts. Question totals and active days cover this five-month view; your best run is all-time. Fact-card reviews don’t affect the calendar, and the Home streak still follows your daily targets.
      </p>
      <MainNavigation activeTab="streak" onNavigate={onNavigate} />
    </main>
  );
}
