/**
 * @file event-api-mapping.ts
 * @description Mapping helpers for the Events API in api.ts, kept in a sibling module so
 * api.ts (over the P1566 size limit) does not grow.
 */
import type { Event, DbEvent, EventMeetingMode } from '@/app/types';
import { meetingModeOf } from '@/app/types/event-fields';

export interface ApiCreateEventInput {
  title: string;
  description: string;
  datetime: string;
  durationMinutes: number;
  timezone: string;
  location: string;
  hostId: string;
  maxAttendees?: number;
  meetingMode?: EventMeetingMode;
}

export interface ApiUpdateEventInput {
  title?: string;
  description?: string;
  datetime?: string;
  durationMinutes?: number;
  timezone?: string;
  location?: string;
  maxAttendees?: number | null;
  meetingMode?: EventMeetingMode;
}

export function mapApiEventFromDb(dbEvent: DbEvent): Event {
  return {
    id: dbEvent.id,
    slug: dbEvent.slug,
    title: dbEvent.title,
    description: dbEvent.description,
    datetime: dbEvent.datetime,
    durationMinutes: dbEvent.duration_minutes,
    timezone: dbEvent.timezone,
    location: dbEvent.location,
    meetingMode: meetingModeOf(dbEvent.meeting_mode),
    hostId: dbEvent.host_id,
    maxAttendees: dbEvent.max_attendees ?? undefined,
    createdAt: dbEvent.created_at,
    status: dbEvent.status,
  };
}

export function buildApiEventInsert(slug: string, input: ApiCreateEventInput): Record<string, unknown> {
  return {
    slug,
    title: input.title,
    description: input.description,
    datetime: input.datetime,
    duration_minutes: input.durationMinutes,
    timezone: input.timezone,
    location: input.location,
    meeting_mode: input.meetingMode ?? 'in_person',
    host_id: input.hostId,
    max_attendees: input.maxAttendees,
    status: 'upcoming',
  };
}

export function buildApiEventUpdate(input: ApiUpdateEventInput): Record<string, unknown> {
  const updateData: Record<string, unknown> = {};
  if (input.title !== undefined) updateData.title = input.title;
  if (input.description !== undefined) updateData.description = input.description;
  if (input.datetime !== undefined) updateData.datetime = input.datetime;
  if (input.durationMinutes !== undefined) updateData.duration_minutes = input.durationMinutes;
  if (input.timezone !== undefined) updateData.timezone = input.timezone;
  if (input.location !== undefined) updateData.location = input.location;
  if (input.maxAttendees !== undefined) updateData.max_attendees = input.maxAttendees;
  if (input.meetingMode !== undefined) updateData.meeting_mode = input.meetingMode;
  return updateData;
}
