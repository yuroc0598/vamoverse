import Foundation

enum RecordedAvailability {
    static let daysFallBack20271107 = #"""
{
 "timezone": "America/Los_Angeles",
 "asOf": "2026-12-04T03:25:25.369Z",
 "revision": 1,
 "role": "private",
 "prerequisite": null,
 "minimum": {
  "role": "private",
  "minutes": 30,
  "privateMinutes": 30,
  "hittingMinutes": null
 },
 "gapMinutes": 0,
 "courts": {
  "state": "known",
  "orderedBy": "name",
  "list": [
   {
    "id": "crt_feb4ab32a89d4f17894dc4202450c1e5",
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
  }
 },
 "days": [
  {
   "date": "2027-11-06",
   "weekday": 6,
   "past": false,
   "startsAt": "2027-11-06T07:00:00.000Z",
   "endsAt": "2027-11-07T07:00:00.000Z",
   "busy": [],
   "occupied": [],
   "writable": true,
   "state": "known",
   "unknownBecause": null,
   "occurrences": []
  },
  {
   "date": "2027-11-07",
   "weekday": 0,
   "past": false,
   "startsAt": "2027-11-07T07:00:00.000Z",
   "endsAt": "2027-11-08T08:00:00.000Z",
   "busy": [],
   "occupied": [],
   "writable": true,
   "state": "known",
   "unknownBecause": null,
   "occurrences": [
    {
     "key": "r:avr_43d9cefd9d8a4dd681463ce711c76bf7@2027-11-07",
     "ruleRef": "r:avr_43d9cefd9d8a4dd681463ce711c76bf7",
     "recurrence": "weekly",
     "collapsed": false,
     "source": {
      "startsAt": "2027-11-07T07:30:00.000Z",
      "endsAt": "2027-11-07T11:00:00.000Z",
      "startTime": "00:30",
      "endTime": "03:00",
      "startOffset": null,
      "endOffset": null
     },
     "court": {
      "intent": "default",
      "state": "resolved",
      "id": "crt_feb4ab32a89d4f17894dc4202450c1e5",
      "name": "Acorn Park"
     },
     "fragments": [
      {
       "fragmentId": "f:2027-11-07T07:30:00.000Z/2027-11-07T11:00:00.000Z@r:avr_43d9cefd9d8a4dd681463ce711c76bf7@2027-11-07",
       "startsAt": "2027-11-07T07:30:00.000Z",
       "endsAt": "2027-11-07T11:00:00.000Z",
       "startTime": "00:30",
       "endTime": "03:00",
       "startOffset": null,
       "endOffset": null,
       "clipped": false,
       "bookable": true
      }
     ]
    }
   ]
  },
  {
   "date": "2027-11-08",
   "weekday": 1,
   "past": false,
   "startsAt": "2027-11-08T08:00:00.000Z",
   "endsAt": "2027-11-09T08:00:00.000Z",
   "busy": [],
   "occupied": [],
   "writable": true,
   "state": "known",
   "unknownBecause": null,
   "occurrences": []
  }
 ]
}
"""#

    static let daysFallBackRepeatedHour20271107 = #"""
{
 "timezone": "America/Los_Angeles",
 "asOf": "2026-12-04T03:25:44.130Z",
 "revision": 1,
 "role": "private",
 "prerequisite": null,
 "minimum": {
  "role": "private",
  "minutes": 30,
  "privateMinutes": 30,
  "hittingMinutes": null
 },
 "gapMinutes": 0,
 "courts": {
  "state": "known",
  "orderedBy": "name",
  "list": [
   {
    "id": "crt_be19c4f89add46c8889627c97b17f3a3",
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
  }
 },
 "days": [
  {
   "date": "2027-11-07",
   "weekday": 0,
   "past": false,
   "startsAt": "2027-11-07T07:00:00.000Z",
   "endsAt": "2027-11-08T08:00:00.000Z",
   "busy": [
    {
     "id": "blk_f",
     "label": "Busy",
     "weekly": false,
     "startsAt": "2027-11-07T08:20:00.000Z",
     "endsAt": "2027-11-07T09:10:00.000Z",
     "startsBeforeDay": false,
     "endsAfterDay": false,
     "startOffset": "-07:00",
     "endOffset": "-08:00"
    }
   ],
   "occupied": [],
   "writable": true,
   "state": "known",
   "unknownBecause": null,
   "occurrences": [
    {
     "key": "r:avr_11514eb120934ad2add3585c3c7e13d0@2027-11-07",
     "ruleRef": "r:avr_11514eb120934ad2add3585c3c7e13d0",
     "recurrence": "weekly",
     "collapsed": false,
     "source": {
      "startsAt": "2027-11-07T08:00:00.000Z",
      "endsAt": "2027-11-07T10:00:00.000Z",
      "startTime": "01:00",
      "endTime": "02:00",
      "startOffset": "-07:00",
      "endOffset": null
     },
     "court": {
      "intent": "default",
      "state": "resolved",
      "id": "crt_be19c4f89add46c8889627c97b17f3a3",
      "name": "Acorn Park"
     },
     "fragments": [
      {
       "fragmentId": "f:2027-11-07T09:10:00.000Z/2027-11-07T10:00:00.000Z@r:avr_11514eb120934ad2add3585c3c7e13d0@2027-11-07",
       "startsAt": "2027-11-07T09:10:00.000Z",
       "endsAt": "2027-11-07T10:00:00.000Z",
       "startTime": "01:10",
       "endTime": "02:00",
       "startOffset": "-08:00",
       "endOffset": null,
       "clipped": true,
       "bookable": true
      }
     ]
    }
   ]
  }
 ]
}
"""#

    static let daysSpringForward20270314 = #"""
{
 "timezone": "America/Los_Angeles",
 "asOf": "2026-12-04T03:25:25.390Z",
 "revision": 1,
 "role": "private",
 "prerequisite": null,
 "minimum": {
  "role": "private",
  "minutes": 30,
  "privateMinutes": 30,
  "hittingMinutes": null
 },
 "gapMinutes": 0,
 "courts": {
  "state": "known",
  "orderedBy": "name",
  "list": [
   {
    "id": "crt_feb4ab32a89d4f17894dc4202450c1e5",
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
  }
 },
 "days": [
  {
   "date": "2027-03-13",
   "weekday": 6,
   "past": false,
   "startsAt": "2027-03-13T08:00:00.000Z",
   "endsAt": "2027-03-14T08:00:00.000Z",
   "busy": [],
   "occupied": [],
   "writable": true,
   "state": "known",
   "unknownBecause": null,
   "occurrences": []
  },
  {
   "date": "2027-03-14",
   "weekday": 0,
   "past": false,
   "startsAt": "2027-03-14T08:00:00.000Z",
   "endsAt": "2027-03-15T07:00:00.000Z",
   "busy": [],
   "occupied": [],
   "writable": true,
   "state": "known",
   "unknownBecause": null,
   "occurrences": [
    {
     "key": "r:avr_43d9cefd9d8a4dd681463ce711c76bf7@2027-03-14",
     "ruleRef": "r:avr_43d9cefd9d8a4dd681463ce711c76bf7",
     "recurrence": "weekly",
     "collapsed": false,
     "source": {
      "startsAt": "2027-03-14T08:30:00.000Z",
      "endsAt": "2027-03-14T10:00:00.000Z",
      "startTime": "00:30",
      "endTime": "03:00",
      "startOffset": null,
      "endOffset": null
     },
     "court": {
      "intent": "default",
      "state": "resolved",
      "id": "crt_feb4ab32a89d4f17894dc4202450c1e5",
      "name": "Acorn Park"
     },
     "fragments": [
      {
       "fragmentId": "f:2027-03-14T08:30:00.000Z/2027-03-14T10:00:00.000Z@r:avr_43d9cefd9d8a4dd681463ce711c76bf7@2027-03-14",
       "startsAt": "2027-03-14T08:30:00.000Z",
       "endsAt": "2027-03-14T10:00:00.000Z",
       "startTime": "00:30",
       "endTime": "03:00",
       "startOffset": null,
       "endOffset": null,
       "clipped": false,
       "bookable": true
      }
     ]
    }
   ]
  },
  {
   "date": "2027-03-15",
   "weekday": 1,
   "past": false,
   "startsAt": "2027-03-15T07:00:00.000Z",
   "endsAt": "2027-03-16T07:00:00.000Z",
   "busy": [],
   "occupied": [],
   "writable": true,
   "state": "known",
   "unknownBecause": null,
   "occurrences": []
  }
 ]
}
"""#

    static let addSuccess = #"""
{
 "unchanged": false,
 "revision": 2,
 "asOf": "2026-12-04T03:25:25.416Z",
 "days": [
  {
   "date": "2027-11-08",
   "weekday": 1,
   "past": false,
   "startsAt": "2027-11-08T08:00:00.000Z",
   "endsAt": "2027-11-09T08:00:00.000Z",
   "busy": [],
   "occupied": [],
   "writable": true,
   "state": "known",
   "unknownBecause": null,
   "occurrences": [
    {
     "key": "o:avo_c83603e78a1943cf9d7c0e149dcf3d49@2027-11-08",
     "ruleRef": "o:avo_c83603e78a1943cf9d7c0e149dcf3d49",
     "recurrence": "once",
     "collapsed": false,
     "source": {
      "startsAt": "2027-11-08T17:00:00.000Z",
      "endsAt": "2027-11-08T19:00:00.000Z",
      "startTime": "09:00",
      "endTime": "11:00",
      "startOffset": null,
      "endOffset": null
     },
     "court": {
      "intent": "default",
      "state": "resolved",
      "id": "crt_feb4ab32a89d4f17894dc4202450c1e5",
      "name": "Acorn Park"
     },
     "fragments": [
      {
       "fragmentId": "f:2027-11-08T17:00:00.000Z/2027-11-08T19:00:00.000Z@o:avo_c83603e78a1943cf9d7c0e149dcf3d49@2027-11-08",
       "startsAt": "2027-11-08T17:00:00.000Z",
       "endsAt": "2027-11-08T19:00:00.000Z",
       "startTime": "09:00",
       "endTime": "11:00",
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
"""#

    static let addErrorStaleRevision = #"""
{
 "status": 409,
 "code": "conflict",
 "message": "Your calendar changed. Try again.",
 "details": {
  "reason": "stale_revision",
  "field": "none",
  "revision": 2,
  "asOf": "2026-12-04T03:25:25.443Z",
  "days": [
   {
    "date": "2027-11-09",
    "weekday": 2,
    "past": false,
    "startsAt": "2027-11-09T08:00:00.000Z",
    "endsAt": "2027-11-10T08:00:00.000Z",
    "busy": [],
    "occupied": [],
    "writable": true,
    "state": "known",
    "unknownBecause": null,
    "occurrences": []
   }
  ]
 }
}
"""#

    static let addErrorOverlapsAvailable = #"""
{
 "status": 409,
 "code": "conflict",
 "message": "This overlaps Available at 9:00 AM.",
 "details": {
  "reason": "overlaps_available",
  "field": "end",
  "kind": "available",
  "startsAt": "2027-11-08T17:00:00.000Z",
  "endsAt": "2027-11-08T19:00:00.000Z",
  "date": "2027-11-08",
  "revision": 2,
  "asOf": "2026-12-04T03:25:25.457Z",
  "days": [
   {
    "date": "2027-11-08",
    "weekday": 1,
    "past": false,
    "startsAt": "2027-11-08T08:00:00.000Z",
    "endsAt": "2027-11-09T08:00:00.000Z",
    "busy": [],
    "occupied": [],
    "writable": true,
    "state": "known",
    "unknownBecause": null,
    "occurrences": [
     {
      "key": "o:avo_c83603e78a1943cf9d7c0e149dcf3d49@2027-11-08",
      "ruleRef": "o:avo_c83603e78a1943cf9d7c0e149dcf3d49",
      "recurrence": "once",
      "collapsed": false,
      "source": {
       "startsAt": "2027-11-08T17:00:00.000Z",
       "endsAt": "2027-11-08T19:00:00.000Z",
       "startTime": "09:00",
       "endTime": "11:00",
       "startOffset": null,
       "endOffset": null
      },
      "court": {
       "intent": "default",
       "state": "resolved",
       "id": "crt_feb4ab32a89d4f17894dc4202450c1e5",
       "name": "Acorn Park"
      },
      "fragments": [
       {
        "fragmentId": "f:2027-11-08T17:00:00.000Z/2027-11-08T19:00:00.000Z@o:avo_c83603e78a1943cf9d7c0e149dcf3d49@2027-11-08",
        "startsAt": "2027-11-08T17:00:00.000Z",
        "endsAt": "2027-11-08T19:00:00.000Z",
        "startTime": "09:00",
        "endTime": "11:00",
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

    static let editErrorNotMinuteAligned = #"""
{
 "status": 400,
 "code": "bad_request",
 "message": "Use whole minutes.",
 "details": {
  "reason": "not_minute_aligned",
  "field": "end",
  "endpoint": "next.endsAt",
  "instant": "2027-11-08T19:00:30.000Z"
 }
}
"""#

}
