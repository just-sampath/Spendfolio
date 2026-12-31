import { useState } from 'react'
import { newId } from '../../../../domain/core/math'
import type { ScreenProps } from '../../../shared/core/types'

export function useFormBase(p: Pick<ScreenProps, 'demo' | 'month' | 'day'>, label: string, record?: string) {
  const [operation] = useState(newId),
    [recordId] = useState(() => record ?? newId())
  const [day] = useState(p.demo || p.month >= p.day.slice(0, 7) ? p.day : p.month + '-01')
  return { operation, record: recordId, day, label }
}
