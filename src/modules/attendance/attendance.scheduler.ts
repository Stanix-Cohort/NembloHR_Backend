import { prisma } from "../../database/prisma.js";
import { markPreviousDayOpenAttendance } from "./attendance.service.js";

const CHECK_INTERVAL_MS = 60_000;

function getLocalDateKey(timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;

  if (!year || !month || !day) {
    throw new Error("UNABLE_TO_DETERMINE_ATTENDANCE_DATE");
  }

  return `${year}-${month}-${day}`;
}

export function startAttendanceRolloverScheduler(): () => void {
  let lastProcessedDate: string | null = null;
  let isRunning = false;

  async function checkAndRunRollover(): Promise<void> {
    if (isRunning) return;

    isRunning = true;

    try {
      const settings = await prisma.attendanceSettings.findUnique({
        where: { id: "default" },
        select: { timezone: true },
      });

      if (!settings) {
        console.warn(
          "Attendance rollover skipped: attendance settings are not configured.",
        );
        return;
      }

      const currentDate = getLocalDateKey(settings.timezone);

      // Run on startup, then only when the company's local date changes.
      if (lastProcessedDate === currentDate) return;

      const result = await markPreviousDayOpenAttendance();

      lastProcessedDate = currentDate;

      console.log(
        `Attendance rollover completed for ${currentDate}. ` +
          `${result.updatedCount} unfinished attendance record(s) marked NOT_CLOCKED_OUT.`,
      );
    } catch (error) {
      console.error("Attendance rollover failed:", error);
    } finally {
      isRunning = false;
    }
  }

  // Catch up immediately when the server starts.
  void checkAndRunRollover();

  // Detect the next day using the company's configured timezone.
  const interval = setInterval(() => {
    void checkAndRunRollover();
  }, CHECK_INTERVAL_MS);

  return () => {
    clearInterval(interval);
    console.log("Attendance rollover scheduler stopped.");
  };
}
