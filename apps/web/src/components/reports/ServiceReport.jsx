import { PerformanceReport } from "./StaffReport.jsx";

const columns = [
  ["category", "Current category", false, true], ["scheduled", "Scheduled appointments"],
  ["completed", "Completed appointments"], ["bookedMinutes", "Booked minutes"],
  ["completedAppointmentValueNpr", "Completed appointment value", true],
  ["averageCompletedAppointmentValueNpr", "Average completed appointment value", true],
];
const archiveStatus = (row) => row.isArchived ? "Archived" : null;

export default function ServiceReport(props) {
  return <PerformanceReport {...props} label="Service" columns={columns} status={archiveStatus} />;
}
