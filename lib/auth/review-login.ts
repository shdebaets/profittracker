// Sign-in for the App Store and Google Play reviewers. Members sign in with Whop, which can email a
// code reviewers never get, so one account (REVIEW_LOGIN_EMAIL) may use a password at /login/review.
// Unset = the page and its link are gone and that account loses its free membership.

const norm = (email: string | undefined) => (email ?? "").trim().toLowerCase()

/** The one email that may sign in with a password, lowercased; "" when reviewer sign-in is off. */
export const reviewEmail = () => norm(process.env.REVIEW_LOGIN_EMAIL)

export const isReviewEmail = (email: string) => reviewEmail() !== "" && norm(email) === reviewEmail()
