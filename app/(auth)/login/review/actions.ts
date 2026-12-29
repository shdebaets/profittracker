"use server"

import { redirect } from "next/navigation"
import { z } from "zod"
import { isReviewEmail } from "@/lib/auth/review-login"
import { reportError } from "@/lib/errors"
import { createClient } from "@/lib/supabase/server"

export type ReviewState = { error?: string }

const schema = z.object({ email: z.string().trim().max(200), password: z.string().max(200) })

// One message for a wrong email and a wrong password, so the form never says which email it takes.
const REFUSED = "That email and password don't match the reviewer account."

export async function signInReviewer(_prev: ReviewState, formData: FormData): Promise<ReviewState> {
  const parsed = schema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return { error: REFUSED }
  const { email, password } = parsed.data
  // Checked before Supabase is asked: no other account can sign in with a password here.
  if (!isReviewEmail(email)) return { error: REFUSED }
  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) {
    reportError(error, "reviewer sign-in")
    const wrong = (error as { code?: string }).code === "invalid_credentials"
    return { error: wrong ? REFUSED : "Sign-in isn't working right now. Wait a minute and try again." }
  }
  redirect("/")
}
