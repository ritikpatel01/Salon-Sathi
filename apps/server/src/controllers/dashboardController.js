
const Appointment = require("../models/Appointment");
const Salon = require("../models/Salon");
const Service = require("../models/Service");
const Staff = require("../models/Staff");
const User = require("../models/User");
const { effectiveBookingStatus } = require("../services/publicBookingPolicy");
const { databaseNow } = require("../services/appointmentReservations");
const { countCustomers } = require("../services/customerDirectory");

// GET /api/dashboard/overview
const getDashboardOverview = async (req, res) => {
  try {
    // Find the salon belonging to the logged-in owner
    const salon = await Salon.findOne({
      owner: req.userId,
    });

    if (!salon) {
      return res.status(404).json({
        success: false,
        message: "Salon not found.",
      });
    }

    const salonId = salon._id;

    // Today's date in Nepal
    const now = new Date();

    const nepalDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kathmandu",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);

    const startOfDay = new Date(`${nepalDate}T00:00:00+05:45`);
    const endOfDay = new Date(`${nepalDate}T23:59:59.999+05:45`);

    // Today's appointment statistics
    const todayAppointments = await Appointment.find({
      salon: salonId,
      appointmentDate: {
        $gte: startOfDay,
        $lte: endOfDay,
      },
    });

    const bookingNow = todayAppointments.some((appointment) => appointment.bookingSource === "public" && appointment.status === "pending")
      ? await databaseNow(salonId) : now;
    const pendingAppointments = todayAppointments.filter(
      (appointment) => effectiveBookingStatus(appointment, bookingNow) === "pending"
    ).length;

    const confirmedAppointments = todayAppointments.filter(
      (appointment) => appointment.status === "confirmed"
    ).length;

    const completedAppointments = todayAppointments.filter(
      (appointment) => appointment.status === "completed"
    ).length;

    const cancelledAppointments = todayAppointments.filter(
      (appointment) => appointment.status === "cancelled"
    ).length;

    // Total salon appointments
    const totalAppointments = await Appointment.countDocuments({
      salon: salonId,
    });

    // Total staff
    const totalStaff = await Staff.countDocuments({
      salon: salonId,
      status: "active",
    });

    // Total services
    const totalServices = await Service.countDocuments({
      salon: salonId,
    });

    const totalCustomers = await countCustomers(salonId);

    // Today's completed appointment value
    const completedAppointmentValueNpr = todayAppointments
      .filter((appointment) => appointment.status === "completed")
      .reduce(
        (total, appointment) => total + appointment.price,
        0
      );

    return res.status(200).json({
      success: true,
      message: "Dashboard overview fetched successfully.",
      data: {
        salon: {
          id: salon._id,
          name: salon.salonName,
        },
        summary: {
          completedAppointmentValueNpr,
          todayAppointments: todayAppointments.length,
          pendingAppointments,
          confirmedAppointments,
          completedAppointments,
          cancelledAppointments,
          totalAppointments,
          totalCustomers,
          totalStaff,
          totalServices,
        },
      },
    });
  } catch (error) {
    console.error("Dashboard overview error.");

    return res.status(500).json({
      success: false,
      message: "Failed to fetch dashboard overview.",
    });
  }
};

module.exports = {
  getDashboardOverview,
};
