import Foundation

enum RecordedBlock {
    static let daysWithCapabilitiesBlock = #"""
{
 "timezone": "America/Los_Angeles",
 "asOf": "2026-12-04T05:17:31.390Z",
 "revision": 0,
 "role": "private",
 "prerequisite": null,
 "minimum": {
  "role": "private",
  "minutes": 60,
  "privateMinutes": 60,
  "hittingMinutes": null
 },
 "gapMinutes": 0,
 "courts": {
  "state": "known",
  "orderedBy": "name",
  "list": [
   {
    "id": "crt_4ef38cf5a94b498ab896ab708701b36a",
    "name": "Acorn Park"
   }
  ]
 },
 "capabilities": {
  "create": {
   "allowed": true,
   "blockedBy": []
  },
  "edit": {
   "allowed": true,
   "blockedBy": []
  },
  "remove": {
   "allowed": true,
   "blockedBy": []
  },
  "block": {
   "allowed": true,
   "blockedBy": []
  }
 },
 "days": [
  {
   "date": "2027-03-10",
   "weekday": 3,
   "past": false,
   "startsAt": "2027-03-10T08:00:00.000Z",
   "endsAt": "2027-03-11T08:00:00.000Z",
   "busy": [],
   "occupied": [],
   "writable": true,
   "blockable": true,
   "state": "known",
   "unknownBecause": null,
   "occurrences": []
  }
 ]
}
"""#

    static let successOnce = #"""
{
 "unchanged": false,
 "revision": 1,
 "asOf": "2026-12-04T05:17:31.426Z",
 "days": [
  {
   "date": "2027-03-10",
   "weekday": 3,
   "past": false,
   "startsAt": "2027-03-10T08:00:00.000Z",
   "endsAt": "2027-03-11T08:00:00.000Z",
   "busy": [
    {
     "id": "blk_bce3cfc77fef4df7b3c823a65a000eef",
     "label": "Busy",
     "weekly": false,
     "startsAt": "2027-03-10T18:00:00.000Z",
     "endsAt": "2027-03-10T19:00:00.000Z",
     "startsBeforeDay": false,
     "endsAfterDay": false,
     "startOffset": null,
     "endOffset": null
    }
   ],
   "occupied": [],
   "writable": true,
   "blockable": true,
   "state": "known",
   "unknownBecause": null,
   "occurrences": []
  }
 ]
}
"""#

    static let errorOverlapsBusy = #"""
{
 "status": 409,
 "code": "conflict",
 "message": "This overlaps Busy at 10:00 AM.",
 "details": {
  "reason": "overlaps_busy",
  "field": "end",
  "kind": "busy",
  "title": "Busy",
  "startsAt": "2027-03-10T18:00:00.000Z",
  "endsAt": "2027-03-10T19:00:00.000Z",
  "date": "2027-03-10",
  "revision": 1,
  "asOf": "2026-12-04T05:17:31.450Z",
  "days": [
   {
    "date": "2027-03-10",
    "weekday": 3,
    "past": false,
    "startsAt": "2027-03-10T08:00:00.000Z",
    "endsAt": "2027-03-11T08:00:00.000Z",
    "busy": [
     {
      "id": "blk_bce3cfc77fef4df7b3c823a65a000eef",
      "label": "Busy",
      "weekly": false,
      "startsAt": "2027-03-10T18:00:00.000Z",
      "endsAt": "2027-03-10T19:00:00.000Z",
      "startsBeforeDay": false,
      "endsAfterDay": false,
      "startOffset": null,
      "endOffset": null
     }
    ],
    "occupied": [],
    "writable": true,
    "blockable": true,
    "state": "known",
    "unknownBecause": null,
    "occurrences": []
   }
  ]
 }
}
"""#

    static let errorOverlapsAvailable = #"""
{
 "status": 409,
 "code": "conflict",
 "message": "This overlaps Available at 9:00 AM.",
 "details": {
  "reason": "overlaps_available",
  "field": "end",
  "kind": "available",
  "title": "Available",
  "startsAt": "2027-03-11T17:00:00.000Z",
  "endsAt": "2027-03-11T20:00:00.000Z",
  "date": "2027-03-11",
  "revision": 2,
  "asOf": "2026-12-04T05:17:31.496Z",
  "days": [
   {
    "date": "2027-03-11",
    "weekday": 4,
    "past": false,
    "startsAt": "2027-03-11T08:00:00.000Z",
    "endsAt": "2027-03-12T08:00:00.000Z",
    "busy": [],
    "occupied": [],
    "writable": true,
    "blockable": true,
    "state": "known",
    "unknownBecause": null,
    "occurrences": [
     {
      "key": "o:avo_e6b316474efa44028d21be3e3cbae35d@2027-03-11",
      "ruleRef": "o:avo_e6b316474efa44028d21be3e3cbae35d",
      "recurrence": "once",
      "collapsed": false,
      "source": {
       "startsAt": "2027-03-11T17:00:00.000Z",
       "endsAt": "2027-03-11T20:00:00.000Z",
       "startTime": "09:00",
       "endTime": "12:00",
       "startOffset": null,
       "endOffset": null
      },
      "court": {
       "intent": "default",
       "state": "resolved",
       "id": "crt_4ef38cf5a94b498ab896ab708701b36a",
       "name": "Acorn Park"
      },
      "fragments": [
       {
        "fragmentId": "f:2027-03-11T17:00:00.000Z/2027-03-11T20:00:00.000Z@o:avo_e6b316474efa44028d21be3e3cbae35d@2027-03-11",
        "startsAt": "2027-03-11T17:00:00.000Z",
        "endsAt": "2027-03-11T20:00:00.000Z",
        "startTime": "09:00",
        "endTime": "12:00",
        "startOffset": null,
        "endOffset": null,
        "clipped": false,
        "bookable": true
       }
      ]
     }
    ]
   }
  ]
 }
}
"""#

    static let errorUntilTooEarly = #"""
{
 "status": 400,
 "code": "bad_request",
 "message": "Pick a date at least one week after the first block.",
 "details": {
  "reason": "until_too_early",
  "field": "until",
  "until": "2027-03-16",
  "revision": 2,
  "asOf": "2026-12-04T05:17:31.508Z",
  "days": [
   {
    "date": "2027-03-10",
    "weekday": 3,
    "past": false,
    "startsAt": "2027-03-10T08:00:00.000Z",
    "endsAt": "2027-03-11T08:00:00.000Z",
    "busy": [
     {
      "id": "blk_bce3cfc77fef4df7b3c823a65a000eef",
      "label": "Busy",
      "weekly": false,
      "startsAt": "2027-03-10T18:00:00.000Z",
      "endsAt": "2027-03-10T19:00:00.000Z",
      "startsBeforeDay": false,
      "endsAfterDay": false,
      "startOffset": null,
      "endOffset": null
     }
    ],
    "occupied": [],
    "writable": true,
    "blockable": true,
    "state": "known",
    "unknownBecause": null,
    "occurrences": []
   }
  ]
 }
}
"""#

    static let errorStaleRevision = #"""
{
 "status": 409,
 "code": "conflict",
 "message": "Your calendar changed. Try again.",
 "details": {
  "reason": "stale_revision",
  "field": "none",
  "revision": 2,
  "asOf": "2026-12-04T05:17:31.518Z",
  "days": [
   {
    "date": "2027-03-10",
    "weekday": 3,
    "past": false,
    "startsAt": "2027-03-10T08:00:00.000Z",
    "endsAt": "2027-03-11T08:00:00.000Z",
    "busy": [
     {
      "id": "blk_bce3cfc77fef4df7b3c823a65a000eef",
      "label": "Busy",
      "weekly": false,
      "startsAt": "2027-03-10T18:00:00.000Z",
      "endsAt": "2027-03-10T19:00:00.000Z",
      "startsBeforeDay": false,
      "endsAfterDay": false,
      "startOffset": null,
      "endOffset": null
     }
    ],
    "occupied": [],
    "writable": true,
    "blockable": true,
    "state": "known",
    "unknownBecause": null,
    "occurrences": []
   }
  ]
 }
}
"""#

    static let errorNotMinuteAligned = #"""
{
 "status": 400,
 "code": "bad_request",
 "message": "Use whole minutes.",
 "details": {
  "reason": "not_minute_aligned",
  "field": "start",
  "endpoint": "next.startsAt",
  "instant": "2027-03-10T21:00:30.000Z"
 }
}
"""#

    static let errorStartPassed = #"""
{
 "status": 400,
 "code": "bad_request",
 "message": "Pick a time that hasn’t passed.",
 "details": {
  "reason": "start_passed",
  "field": "start",
  "revision": 2,
  "asOf": "2026-12-04T05:17:31.529Z",
  "days": [
   {
    "date": "2026-12-03",
    "weekday": 4,
    "past": false,
    "startsAt": "2026-12-03T08:00:00.000Z",
    "endsAt": "2026-12-04T08:00:00.000Z",
    "busy": [],
    "occupied": [],
    "writable": true,
    "blockable": true,
    "state": "known",
    "unknownBecause": null,
    "occurrences": []
   }
  ]
 }
}
"""#

    static let errorWeeklyClockChange = #"""
{
 "status": 400,
 "code": "bad_request",
 "message": "This time can’t repeat every week across a clock change.",
 "details": {
  "reason": "weekly_clock_change",
  "field": "recurrence",
  "recurrence": "weekly",
  "revision": 2,
  "asOf": "2026-12-04T05:17:31.549Z",
  "days": [
   {
    "date": "2027-10-31",
    "weekday": 0,
    "past": false,
    "startsAt": "2027-10-31T04:00:00.000Z",
    "endsAt": "2027-11-01T04:00:00.000Z",
    "busy": [],
    "occupied": [],
    "writable": true,
    "blockable": true,
    "state": "known",
    "unknownBecause": null,
    "occurrences": []
   }
  ]
 }
}
"""#

}
