import { useEffect, useState } from 'react'

// Live queries can add another due card while reading either side of a
// question. Only advance once this card has left the active queue.
export function useReviewCard<T extends { id: string }>(queue: T[]) {
  const [current, pin] = useState<string>()
  const card = queue.find((item) => item.id === current) ?? queue[0]
  useEffect(() => pin(card?.id), [card?.id])
  return card
}
