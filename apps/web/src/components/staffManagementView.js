export const staffProfileViewReducer = (state, action) => {
  switch (action.type) {
    case "OPEN_PROFILE":
      return { mode: "profileLoading", staff: null };
    case "PROFILE_LOADED":
      return action.staff
        ? { mode: "profile", staff: action.staff }
        : { mode: "list", staff: null };
    case "PROFILE_FAILED":
    case "CLOSE_PROFILE":
      return { mode: "list", staff: null };
    default:
      return state;
  }
};

export const openStaffProfile = async (member, api, dispatch) => {
  dispatch({ type: "OPEN_PROFILE" });
  const response = await api.get(`/staff/${member._id}`);
  dispatch({ type: "PROFILE_LOADED", staff: response.data?.staff || null });
};
