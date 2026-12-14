"use client"

import { useEffect, useState } from "react"
import { signPhotos } from "@/app/(app)/actions/photos"
import type { Item } from "@/lib/types"

/**
 * Lists carry only an item's cover link, so an open sheet fetches the rest. `state` is "ready" once
 * every photo has its link: wait for it before a form or listing uses them, so none goes out missing.
 * A new `opened` number signs them again, because links expire after an hour.
 */
export function useAllPhotos(item: Item | null, opened: number) {
  const paths = item?.photo_paths ?? []
  const key = paths.length > (item?.photo_urls.length ?? 0) ? paths.join("|") : ""
  const [loaded, setLoaded] = useState<{ key: string; urls: string[] | null }>({ key: "", urls: [] })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!key) return
    let stale = false
    const want = key.split("|")
    const finish = (urls: string[] | null) => {
      if (!stale) setLoaded({ key, urls: urls?.length === want.length ? urls : null })
    }
    signPhotos(want).then(finish, () => finish(null))
    return () => {
      stale = true
    }
  }, [key, opened, attempt])

  const mine = loaded.key === key ? loaded : null
  const state: "ready" | "loading" | "failed" = !key ? "ready" : !mine ? "loading" : mine.urls ? "ready" : "failed"
  return {
    item: item && key && mine?.urls ? { ...item, photo_urls: mine.urls } : item,
    state,
    retry: () => {
      setLoaded({ key: "", urls: [] })
      setAttempt((n) => n + 1)
    },
  }
}
