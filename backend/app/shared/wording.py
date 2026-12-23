from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.shared.app_routes import AppRoute

OFFERING_KINDS = ("private", "semi_private", "group", "hitting")

KIND_LABELS = {"private": "Private lesson", "semi_private": "Group lesson", "group": "Group lesson", "hitting": "Paid hitting"}

OFFERING_NOUNS = {"private": "lesson", "semi_private": "lesson", "group": "lesson", "hitting": "paid hitting session"}

PAY_METHOD_LABELS = {"card": "Card", "venmo": "Venmo", "zelle": "Zelle", "cash": "Cash"}

WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

PAYMENT_PURPOSE_LABELS = {"booking": "Lesson", "package": "Package", "late_cancel_fee": "Late-cancel fee", "no_show_fee": "No-show fee", "event": "Sign-up"}

BOOKING_STATUS_LABELS = {"confirmed": "Booked", "held": "Pay to keep your spot", "invited": "Invited: confirm", "offered": "A spot opened: take it", "requested": "Waiting for the coach", "waitlisted": "On the waitlist"}

ROSTER_STATUS_LABELS = {"confirmed": {"label": "Booked", "variant": "success"}, "attended": {"label": "Attended", "variant": "success"}, "held": {"label": "Paying now", "variant": "warning"}, "invited": {"label": "Invited · not confirmed yet", "variant": "warning"}, "offered": {"label": "Spot offered", "variant": "warning"}, "requested": {"label": "Asking to join", "variant": "warning"}, "waitlisted": {"label": "Waitlist", "variant": "muted"}, "no_show": {"label": "Didn’t show up", "variant": "error"}, "cancelled": {"label": "Cancelled", "variant": "muted"}, "late_cancelled": {"label": "Cancelled late", "variant": "error"}, "declined": {"label": "Declined", "variant": "muted"}}

ROSTER_PAYMENT_LABELS = {"due": "Not paid", "charging": "Charging card", "failed": "Card didn’t go through", "disputed": "Disputed with their bank", "paid": "Paid", "paid_external": "Paid", "credit": "Prepaid", "refunded": "Refunded", "waived": "No charge", "none": ""}

CERTIFICATION_COPY = {"sectionTitle": "Certifications", "selfReported": "Self-reported", "expired": "Expired", "otherPlaceholder": "Certification name", "reminderTitle": "A certification expires soon"}

MONEY_COPY = {"cardProcessing": "Players pay the card fee on top of your price.", "notPaidHelp": "When someone pays you cash, Venmo or Zelle, tap Mark paid. We remind them for you the day after, then after 3 and 7 days.", "allPaid": "Everyone has paid.", "notPaidAmount": "{amount} not paid", "notPaidTitle": "Not paid yet · {amount}", "comingUp": "Coming up · {lessons} · {amount}", "notPaidTodoOne": "{count} player hasn’t paid yet · {amount}", "notPaidTodoMany": "{count} players haven’t paid yet · {amount}"}

FEE_COPY = {"processingFee": "Card fee", "feeLine": "+ {fee} card fee", "noFee": "No fee", "price": "Price", "total": "Total", "paidByPlayers": "Card fees paid by players", "notRefunded": "The card fee isn’t given back.", "payWithFee": "Pay {total} ({amount} + {fee} card fee)"}

OVERLAP_COPY = {"removeThem": "Remove them and publish", "removeIt": "Remove it and publish", "keepBoth": "Keep both and publish", "cancel": "Cancel", "pickAnother": "Pick another time.", "eventOne": "You have {event} on {date}, {range}.", "eventMany": "You have {event} on {dates}.", "skipOne": "Skip {date}", "skipMany": "Skip these {n} dates", "pickAnotherButton": "Pick another time", "holidays": "This includes {list}. Skip {them}?", "skipHolidays": "Skip them", "keepHolidays": "Keep them", "skipHolidayOne": "Skip it", "keepHolidayOne": "Keep it"}

STUDENT_COPY = {"prepaidTitle": "Prepaid", "prepaidLeft": "{left} of {of} left", "prepaidUseBy": "Use by {date}", "cancelledBy": "Cancelled by {name}", "cancelledByYou": "Cancelled by you", "paidWithFee": "{amount} (+ {fee} card fee)", "notConfirmed": "Not confirmed", "campsTitle": "Camps & tournaments", "lessonsTitle": "Lessons coming up", "notPaidTitle": "Not paid", "paidTitle": "Paid (last 90 days)", "fateNoShow": "No-show", "fateRemoved": "Removed", "fateCancelled": "Cancelled", "fateToSend": "{amount} to send back", "fateSent": "Sent back", "fateRefunded": "Refunded {amount}", "comingUp": "Coming up · {lessons}", "comingUpUnpaid": "Coming up · {lessons} · {amount} not paid yet", "notPaidYet": "{amount} not paid yet", "nothingBooked": "Nothing booked", "lessons": "{n} lesson|{n} lessons", "camps": "{n} camp|{n} camps", "tournaments": "{n} tournament|{n} tournaments", "comingUpTitle": "Coming up", "allPaid": "All paid", "came": "Came", "missed": "Didn’t come", "historyTitle": "History", "removeConfirm": "{name} won’t show in your chats and groups. You can still message about lessons already booked. {name} comes back if they book again."}

CONNECT_COPY = {"connect": "Connect", "pending": "Pending", "message": "Message", "accept": "Accept", "decline": "Decline", "accepted": "Accepted", "declined": "Declined", "requests": "Requests", "notConnected": "Connect with {name} first.", "verifyPhone": "Verify your phone number to send a request.", "self": "That’s you.", "already": "You’re already connected with {name}.", "theyAsked": "{name} already asked you. Accept it under Requests.", "requestTitle": "{name} wants to connect", "requestBody": "Accept or decline under Requests in Chat.", "acceptedTitle": "{name} accepted your request", "acceptedBody": "You can message each other now.", "sysConnected": "{a} and {b} are connected"}

PHOTO_COPY = {"add": "Add photo", "change": "Change photo", "remove": "Remove photo", "notImage": "That file isn’t a photo. Use a JPEG, PNG or WebP.", "tooBig": "That photo is too big. Pick one under 10 MB."}

THREAD_COPY = {"more": "More", "details": "Details", "eventDetails": "Event details", "lessonDetails": "Lesson details", "settings": "Chat settings", "message": "Message", "send": "Send", "noMessages": "No messages yet.", "replyPrivately": "Reply", "info": "Info", "me": "Me", "allDates": "All dates", "removeDate": "Remove this date", "removeDateConfirm": "Remove {date} from your chats? Just you — the chat and everyone else stay.", "dateRemoved": "Removed."}

PLAYERS_COPY = {"roles": {"coach": "Coach", "hitter": "Paid hitting", "both": "Coach · Paid hitting", "player": "Player"}, "sessions": "Sessions", "players": "Players", "search": "Name, @username or phone", "findVisibility": "Who can find you", "visibility": {"everyone": "Everyone", "connections": "Connections only", "none": "No one"}, "city": "City", "username": "Username", "nearYou": "Near you"}

KID_COPY = {"cantRemoveTitle": "Can’t remove {name} yet", "hasUpcomingOne": "{name} has 1 booking coming up. Cancel it first.", "hasUpcomingMany": "{name} has {n} bookings coming up. Cancel them first.", "settling": "Payments for lessons that just ended go through within a few hours."}

USERNAME_COPY = {"invalid": "Use 3 to 20 letters, numbers, dots or underscores.", "taken": "@{username} is taken. Try another.", "reserved": "That username isn’t available. Try another."}

FIND_CARD_COPY = {"from": "from {price}", "nextOpen": "Next open: {when}", "spotsLeft": "{n} spot left|{n} spots left", "fullWaitlist": "Full · waitlist", "kidsOnly": "Kids only", "needsOk": "{coach} will need to OK it", "coach": "Coach", "hitter": "Paid hitting", "both": "Coach · Paid hitting", "book": "Book", "paidHitting": "Paid hitting", "groupSmall": "Group, up to 4 players", "what": {"private": "Private", "semi_private": "Group", "group": "Group", "hitting": "Paid hitting", "camp": "Camp", "tournament": "Tournament"}, "free": "Free", "types": {"tournament": "Tournament", "camp": "Camp · {days}", "campPlain": "Camp", "hitting": "Paid hitting · 1 player", "private": "Private lesson · 1 player", "group": "Group lesson{weekly} · {size}", "weekly": " · weekly", "two": "2 players", "upTo": "up to {n} players", "days": "{n} day|{n} days"}}

INVITE_TO_COPY = {"title": "{coach} invited {who} to {what}", "body": "Tap to see it and sign up.", "already": "Already signed up", "today": "Already invited today", "and": " and "}

CHAT_UPDATE_KINDS = ("booking_confirmed", "booking_moved", "booking_cancelled", "invite", "payment_remind", "payment_sent", "payment_received", "dispute", "refund", "waitlist", "lesson_moved", "court_changed", "lesson_cancelled", "camp_day_cancelled", "camp_day_plan")

CHAT_UPDATE_COPY = {"booking_confirmed": {"scope": "direct", "title": "Booking confirmed", "actors": ["coach", "family", "system"], "required": ["family", "item", "coach", "when"], "coach": {"text": "{family} booked {item} for {when}."}, "others": {"text": "{item} with {coach} is booked for {when}.", "self": "You booked {item} with {coach} for {when}."}}, "booking_moved": {"scope": "direct", "title": "Lesson moved", "actors": ["coach"], "required": ["item", "coach", "from", "to", "day", "mine"], "optional": {"headline": "", "date": ""}, "coach": {"text": "{coach} moved {item} from {from} to {to} on {day}.", "self": "You moved {item} from {from} to {to} on {day}."}, "others": {"text": "{coach} moved {mine} from {from} to {to}{date}."}}, "booking_cancelled": {"scope": "direct", "title": "Lesson cancelled", "actors": ["coach"], "required": ["item", "coach", "when", "mine"], "coach": {"text": "{coach} cancelled {item} on {when}.", "self": "You cancelled {item} on {when}."}, "others": {"text": "{coach} cancelled {mine} on {when}."}}, "invite": {"scope": "direct", "title": "Invite", "actors": ["coach"], "required": ["family", "item", "coach", "who"], "optional": {"headline": "", "state": ""}, "coach": {"text": "{coach} invited {family} to {item}.", "self": "You invited {family} to {item}."}, "others": {"text": "{coach} invited {who} to {item}."}}, "payment_remind": {"scope": "direct", "title": "Payment", "actors": ["coach"], "required": ["family", "item", "coach", "amount"], "coach": {"text": "{coach} reminded {family} to pay {amount} for {item}.", "self": "You reminded {family} to pay {amount} for {item}."}, "others": {"text": "{coach} reminded you to pay {amount} for {item}."}}, "payment_sent": {"scope": "direct", "title": "Payment", "actors": ["family"], "required": ["family", "item", "amount", "method", "coach"], "coach": {"text": "{family} says they sent {amount} by {method} for {item}."}, "others": {"text": "You sent {amount} · waiting for {coach}.", "self": "You sent {amount} · waiting for {coach}."}}, "payment_received": {"scope": "direct", "title": "Payment", "actors": ["coach"], "required": ["family", "item", "amount", "coach"], "coach": {"text": "{family} says they paid {amount} outside the app.", "self": "You marked it received."}, "others": None}, "dispute": {"scope": "direct", "title": "Payment", "actors": ["coach"], "required": ["family", "item", "coach", "amount"], "coach": {"text": "{coach} hasn’t received {amount} for {item}.", "self": "You haven’t received {amount} for {item}."}, "others": None}, "refund": {"scope": "direct", "title": "Refund sent", "actors": ["coach"], "required": ["family", "item", "amount", "coach"], "coach": {"text": "{coach} sent {family} a {amount} refund for {item}.", "self": "You sent {family} a {amount} refund for {item}."}, "others": {"text": "{coach} sent you a {amount} refund for {item}."}}, "waitlist": {"scope": "direct", "title": "Waitlist", "actors": ["system"], "required": ["family", "position", "item"], "coach": {"text": "{family} is #{position} on the waitlist for {item}."}, "others": {"text": "You’re #{position} on the waitlist for {item}.", "self": "You’re #{position} on the waitlist for {item}."}}, "lesson_moved": {"scope": "group", "title": "Lesson moved", "actors": ["coach"], "required": ["coach", "title", "day", "from", "to"], "coach": {"text": "{coach} moved {day}’s {title} from {from} to {to}.", "self": "You moved {day}’s {title} from {from} to {to}."}, "others": {"text": "{coach} moved {day}’s {title} from {from} to {to}."}}, "court_changed": {"scope": "group", "title": "Court changed", "actors": ["coach"], "required": ["coach", "title", "day", "court", "place"], "coach": {"text": "{coach} moved {day}’s {title} to {court} at {place}.", "self": "You moved {day}’s {title} to {court} at {place}."}, "others": {"text": "{coach} moved {day}’s {title} to {court} at {place}."}}, "lesson_cancelled": {"scope": "group", "title": "Lesson cancelled", "actors": ["coach"], "required": ["coach", "title", "day"], "coach": {"text": "{coach} cancelled {day}’s {title}.", "self": "You cancelled {day}’s {title}."}, "others": {"text": "{coach} cancelled {day}’s {title}."}}, "camp_day_cancelled": {"scope": "group", "title": "Camp cancelled", "actors": ["coach"], "required": ["coach", "title", "day"], "coach": {"text": "{coach} cancelled {day}’s {title}. Refunds go out as shown.", "self": "You cancelled {day}’s {title}. Refunds go out as shown."}, "others": {"text": "{coach} cancelled {day}’s {title}. Refunds go out as shown."}}, "camp_day_plan": {"scope": "group", "title": "Day plan", "actors": ["coach"], "required": ["coach", "title", "day", "text"], "coach": {"text": "{coach} posted {day}’s plan: {text}.", "self": "You posted {day}’s plan: {text}."}, "others": {"text": "{coach} posted {day}’s plan: {text}."}}}

CHAT_UPDATE_ACTIONS = {"payment_remind": {"label": "View payment", "path": "/money"}, "payment_sent": {"label": "View payment", "path": "/money"}, "payment_received": {"label": "View payment", "path": "/money"}, "refund": {"label": "View refund", "path": "/money"}, "invite": {"label": "View invite", "path": "/crew"}, "booking_confirmed": {"label": "View booking", "path": "/sessions"}, "booking_moved": {"label": "View booking", "path": "/sessions"}, "booking_cancelled": {"label": "View booking", "path": "/sessions"}, "waitlist": {"label": "View lesson", "path": "/sessions"}, "lesson_moved": {"label": "View lesson", "path": "/sessions"}, "lesson_cancelled": {"label": "View lesson", "path": "/sessions"}, "court_changed": {"label": "View lesson", "path": "/sessions"}, "camp_day_cancelled": {"label": "View day", "path": "/events"}, "camp_day_plan": {"label": "Day plan", "path": "/events"}}

CHAT_UPDATE_SECOND_ACTIONS = {"payment_sent": {"label": "Check payment", "path": "/money"}}

CHAT_UPDATE_GROUP_FORBIDDEN = ("kid", "family", "amount", "method", "item")

MESSAGE_COPY = {"removedStudent": "You can message {coach} again once you book with them.", "removedByCoach": "{name} isn’t on your client list anymore.", "youBlocked": "You blocked {name}. You can’t message, book or invite each other.", "cantMessage": "You can’t message {name}.", "cantBook": "You can’t book {name}.", "pairBlocked": "This isn’t available right now.", "announcement": "Only {coach} can post here. Your reply goes to them privately.", "leaveBooked": "You can leave once you’re not booked in it.", "memberNoName": "Member", "kids": "{n} kid|{n} kids", "players": "{n} player|{n} players", "listAnd": " and ", "needsInvite": "Ask the coach for their invite link.", "rejoin": "Book with {coach} to start again.", "ownPage": "That’s you.", "fromIn": "{name} in {title}", "from": "Message from {name}", "cantLeave": "You can’t leave this chat.", "cantHide": "You can mute this group instead.", "deletedAccount": "Deleted account", "requestNotPending": "That request has already been answered.", "requestNotHitting": "Only a paid hitting request can be messaged from here.", "noReachableAdult": "There is no adult to message for this request.", "archivedChat": "This chat is from a past date, so it’s read-only.", "requestBlocked": "You can’t message this person.", "mentionInvalid": "That person can’t be mentioned.", "onlyGroups": "Only group chats can be switched.", "oneToOneOnly": "You can do this from a 1:1 chat.", "reportGroupNotGroup": "You can report a group from a group chat.", "reportGroupAdmin": "Group admins can’t report their own group.", "sysBooked": "{who} booked {what} with {coach} for {when}", "sysJoined": "{who} joined through {coach}’s link", "sysWhat": {"private": "a private lesson", "hitting": "a paid hitting session"}}

OFFERING_COPY = {"onlyForStudent": "Only {name} can see this lesson"}

PHONE_INVITE_COPY = {"text": "{hi}, it’s {coach}. I set up a lesson for you on Vamoverse. Join with this number to accept it: {link}", "hi": "Hi {first}", "hiNoName": "Hi", "yourCoach": "your coach", "onlyFor": "Only {name} ({phone}) can see this lesson.", "published": "Published. {name} gets it at {phone}. You can also share your invite link with them.", "noticeTitle": "{coach} set up a lesson for you", "noticeBody": "Connect to see it and accept.", "joinText": "{hi}, it’s {coach}. Join me on Vamoverse with this number: {link}", "joinNoticeTitle": "{coach} invited you to connect", "joinNoticeBody": "Connect to book and message.", "eventText": "{hi}, it’s {coach}. I’m holding a camp spot for you on Vamoverse. Join with this number to sign up: {link}", "eventNoticeTitle": "{coach} invited you to a camp", "eventNoticeBody": "Connect to see it and sign up.", "sent": "Invite sent by text.", "sentMany": "Invites sent by text.", "sentSome": "{n} sent by text. The rest are under Not joined yet; you can text them tomorrow.", "sentNone": "You’ve sent today’s invite texts. They’re under Not joined yet; you can text them tomorrow.", "badPhone": "Check the number for {name}.", "badPhoneNoName": "Check that number."}

SERIES_GAP_COPY = {"cancelled": "{date} · cancelled", "skipped": "{date} · skipped", "skippedEvent": "{date} · skipped · {event} that day", "skippedHoliday": "{date} · skipped · holiday", "removed": "{date} · removed · no one was booked", "addBack": "Add it back", "added": "Added {date} back.", "already": "There’s already a lesson that day.", "stopped": "This series is stopped.", "stoppedSeats": "Series stopped · no new bookings", "stoppedBooked": "{names} booked · series stopped, no new bookings"}

CANCEL_SIGNUP_COPY = {"familyTitle": "You cancelled {whose} {title} sign-up.", "familyCard": "{amount} is going back to your card.", "coachTitle": "{payer} cancelled {kid}’s {title} sign-up", "coachTitleSelf": "{payer} cancelled their {title} sign-up", "coachCard": "{amount} refunded to {payer}’s card."}

EVENT_COUNTS_COPY = {"signedUp": "{n} signed up", "paying": "{n} paying now", "waiting": "{n} waiting", "notPaid": "{amount} not paid yet"}

TODO_COPY = {"title": "To do · {n}", "answer": "Answer", "check": "Check", "admit": "Admit", "claimFor": "{said} for {whose}{title}", "claimAsk": "{payer} says they paid {amount} by {method} for {whose}{title}.", "waiting": "{name} is waiting for {title}", "notPaid": "{name} hasn’t paid for {date} · {amount}", "sendBack": "Send {name} {amount} back {method}"}

ME_COPY = {"you": "You", "family": "Family", "moneyGroup": "Money", "coaching": "Coaching", "settings": "Settings", "addRating": "Add your rating", "addKidRating": "Add {name}’s rating", "publicPage": "Public page", "share": "Share", "shareText": "Book a lesson on Vamoverse: {url}", "addChild": "Add your child", "money": "Money", "toPay": "To pay {amount}", "earned": "{amount} in the last 30 days", "setUpPay": "Set up how you get paid", "nothingToPay": "Nothing to pay", "lessons": "Lessons", "hitting": "Paid hitting", "sessions": "Sessions", "students": "Students · {n}", "players": "Players · {n}", "packages": "Packages", "prices": "Prices", "cancelRules": "Cancellation rules", "homeCourts": "Home courts", "coachGap": "Time between lessons", "startCoaching": "Start coaching", "notifications": "Notifications", "calendarSync": "Calendar sync", "account": "Account", "signOut": "Sign out", "deleteAccount": "Delete account"}

CONNECTOR_COPY = {"connectAgent": "Connect an AI agent", "title": "Connected agents", "addTitle": "Add an agent", "readOnly": "Read only", "readAndChange": "Read and change", "readDesc": "Sees your schedule and bookings.", "writeDesc": "Books, moves, and cancels for you.", "lastUsedNever": "Not used yet", "waitingToConnect": "Waiting to connect — finish sign-in in the agent app", "disconnect": "Disconnect", "disconnectedTitle": "{name} disconnected", "disconnectedBody": "Access revoked — {name} can no longer reach your account.", "levelLabel": "Level", "allowTitle": "Allow access?", "allowApprove": "Allow", "allowDeny": "Don’t allow", "allowUnknownLevel": "Unknown access level. Start again from your agent app.", "allowSubtitle": "{name} wants access to your Vamoverse account.", "allowSentTo": "After you allow, you’ll be sent to {host}.", "unverifiedApp": "Unverified app: not made by Vamoverse, Anthropic or OpenAI.", "roleSee": {"coach": "See your calendar, students and messages", "parent": "See your children’s lessons, payments and messages", "player": "See your lessons and what you owe", "hitter": "See your hitting sessions and messages"}, "roleAct": {"coach": "Create and move lessons, add or block times", "parent": "Book and cancel your children’s lessons", "player": "Book and cancel your lessons", "hitter": "Set your hitting hours and block time"}, "sendMessages": "Send messages for you"}

ME_TABS_COPY = {"calendar": "Calendar", "chat": "Chat", "find": "Find", "me": "Me", "lesson": "Lesson", "camp": "Camp", "emailHint": "Add an email to get emails.", "emailRequired": "Add an email first.", "badTimeZone": "That time zone isn’t one we know."}

ATTENDANCE_COPY = {"notStarted": "It hasn’t started yet.", "done": "Marked {n} as there.", "nobody": "No one was booked.", "already": "Everyone was already marked."}

TODO_THREAD_COPY = {"invited": "{coach} invited {who} to {title}", "offer": "A spot opened in {title}", "confirmBy": "confirm by {time}", "moved": "{whose} lesson moved", "movedGroup": "{whose} group moved", "your": "Your", "pay": "Pay for {what}", "check": "Check {payer}’s payment", "claim": "Check {payer}’s {amount} {method}", "request": "{name} asked to join {title}", "waiting": "{name} is waiting for a spot in {title}", "attendance": "Record {title} attendance", "empty": "No tasks yet", "donePrefix": "Done", "pendingReminder": "Reminder sent to {name} · still waiting", "declinedInvite": "Declined the invite from {coach}", "acceptedInvite": "Accepted the lesson with {coach}", "confirmedMove": "Confirmed the new time", "confirmedPayment": "Confirmed {amount} from {payer}", "confirmedPaymentNoAmount": "Confirmed the payment from {payer}", "letIn": "Let {name} in", "declinedRequest": "Declined {name}’s request", "attendanceAll": "Saved attendance · everyone came", "attendanceSaved": "Saved attendance"}

TODO_LIST_COPY = {"invited": "{coach} invited {who} to {title} on {when}.", "invitedSeries": "{coach} invited {who} to {lessons} · {days} from {date}", "weekly": "weekly {lessons}", "everyWeeks": "{lessons} every {n} weeks", "declineSeries": "Decline all {n} lessons?", "offered": "A spot opened in {title} on {when}. Confirm by {time}.", "pay": "You need to pay {amount} for {what}.", "payTo": "You need to pay {coach} {amount} for {what}.", "payFee": "You need to pay {amount} {fee} for {what}.", "payFeeTo": "You need to pay {coach} {amount} {fee} for {what}.", "payOn": "{what} on {date}", "payAmount": "Pay {amount}", "moved": "{coach} moved {item} to {when}.", "movedCourt": "{coach} moved {item} to {court}.", "my": "your", "theirs": "the", "noShowFee": "no-show fee", "lateFee": "late cancel fee", "cardFailed": "Card didn’t go through", "request": "{name} asked to join {title} on {when}.", "waiting": "{name} is waiting for a spot in {title} on {when}.", "admit": "Admit", "attendance": "Attendance for {title} isn't marked yet.", "everyoneCame": "Everyone came", "your": "your", "kids": "{kid}’s", "you": "you", "ok": "OK", "cantGo": "Can’t make it", "accept": "Accept", "decline": "Decline", "confirm": "Confirm", "pay_": "Pay", "gotIt": "Got it", "remind": "Remind", "message": "Message", "letIn": "Let in", "allCame": "All came", "attendanceButton": "Attendance", "open": "Open", "declineInvite": "Decline this invite?", "declineRequest": "Turn down {name}?"}

SERIES_MOVE_COPY = {"weeklyTitle": "are now on {days} at {time}.", "onceTitle": "moved to {when}.", "newDates": "New dates: {dates}.", "cancelledOne": "{date} is cancelled.", "cancelledMany": "{dates} are cancelled.", "cantMake": "Can’t make it? Cancel free from your booking.", "placeTitle": "{whose} {lessons} with {coach} are now at {place}.", "placeFrom": "From {date}.", "noPlace": "a place your coach will confirm", "duration": "Each lesson is now {n} minutes.", "methodGoneTitle": "{title}: new ways to pay", "methodGoneBody": "{coach} no longer takes {methods}, so pay {how}.", "methodGoneNone": "{coach} no longer takes {methods}. Ask {coach} how to pay."}

OFFERING_FACT_COPY = {"private": "Private", "groupLesson": "Group lesson", "juniors": "Juniors", "weekly": "weekly", "everyOtherWeek": "every other week", "everyNWeeks": "every {n} weeks", "twoPlayers": "2 players", "upTo": "up to {n} players", "minutes": "{n} min", "perPlayer": "{price} per player"}

CANCEL_RULE_COPY = {"free": "Free to cancel.", "freeUntil": "Free to cancel until {when}.", "charges": "It’s less than {hours} away. {coach} charges {amount} for that.", "package": "It’s less than {hours} away, so it uses one lesson from your package.", "noCharge": "It’s less than {hours} away, but {coach} doesn’t charge for that.", "nothingDue": "No charge.", "cardBack": "You get {back} back of {paid}.", "allBack": "You get {back} back.", "withdrawFree": "Withdrawing is free.", "coachFull": "They get everything back.", "cardBackFeeKept": "You get {back} back of {paid}; the {fee} card fee is kept.", "sendsBack": "{coach} sends you {back} back of {paid}.", "nothingBack": "Nothing comes back of the {paid} you paid.", "nothingCharged": "Cancelled. Nothing was charged."}

PICK_TIME_COPY = {"askCoach": "Message {coach}", "draft": "Hi {coach}, {who} can’t make {when}. Could we find another time?", "until": "You can switch until {when}.", "tooLate": "It’s too close to the lesson to switch now. Message {coach} to find another time.", "notBooked": "Only a booked lesson can move to another time.", "gone": "That time isn’t open any more. Pick another one.", "spots": "{n} {spots} left", "alreadyThere": "You’re already booked at that time.", "done": "Moved to {when}. {coach} has been told.", "coachTitle": "{name} moved to {when}", "coachBody": "From {title}, {when}.", "groupCoachOnly": "Only the coach can move a group lesson. Message {coach} to find another time.", "wrongClass": "That time is a different class. Pick another {title} time."}

MOVE_COPY = {"reminderTitle": "Reminder: {title} is now {when}", "reminderBody": "Tap OK, or cancel free any time before it starts.", "okDone": "Thanks. See you then.", "ask": "{coach} moved this to {when}.", "askFrom": "{coach} moved {whose} {title} from {from} to {to}.", "courtAsk": "{coach} moved {whose} {title} to {court}.", "courtAlso": "New court: {court}.", "courtTitle": "{title}: new court", "tapToAnswer": "Tap to answer.", "movedTitle": "{title} moved", "okLabel": "OK", "cantLabel": "Can’t go", "nothingToAnswer": "There’s no change to answer here.", "needPreview": "People are booked, so check who will be told first.", "willBeTold": "{names} will be told. They can cancel free until it starts.", "paidByCard": "{names} paid by card. They get a full refund only if they cancel.", "cantMove": "{dates} can’t move, so {they} cancelled and everyone booked is told.", "noOneBooked": "No one is booked, so no one needs to be told."}

STOP_SERIES_COPY = {"title": "Stop {series}?", "titlePlain": "Stop this series?", "bodyBookedOne": "1 {lessons} is booked ({list}).", "bodyBookedMany": "{count} {lessons} are booked ({list}).", "invitesOne": "1 invitation {who} hasn’t confirmed yet will be withdrawn.", "invitesMany": "{count} invitations {who} hasn’t confirmed yet will be withdrawn.", "askOne": "Cancel it too, or keep it?", "askMany": "Cancel them too, or keep them?", "askInvites": "Withdraw them and stop?", "withdrawStop": "Withdraw them and stop", "noticeInviteOne": "The invitation for {when} is withdrawn.", "noticeInvitesMany": "The {count} invitations for {when} are withdrawn.", "noticeStaysOne": "{whose} {when} lesson stays booked.", "noticeStaysMany": "{whose} lessons on {when} stay booked.", "noticeTitle": "{series} with {coach} has stopped.", "noticeOne": "{whose} lesson on {when} is cancelled.", "noticeMany": "{whose} lessons on {when} are cancelled.", "noticeNothing": "Nothing was paid, so there’s nothing to refund.", "noticePackage": "The lessons go back on your package.", "bodyEmpty": "Future {lessons} come off your schedule.", "cancelAll": "Cancel all {count} and stop", "cancelOne": "Cancel it and stop", "keep": "Stop, keep the booked ones", "keepOne": "Stop, keep the booked one", "stop": "Stop", "back": "Back", "doneCancelled": "Stopped. {count} {lessons} cancelled; {who} {was} told.", "doneKept": "Stopped. {count} booked {lessons} stay on your schedule.", "doneKeptOne": "Stopped. 1 booked {lessons} stays on your schedule.", "done": "Stopped.", "families": "{count} families"}

SERIES_STATUS_COPY = {"removeEmpty": "Remove the {n} empty {dates}", "removeEmptyOne": "Remove the empty date", "removeEmptyOneConfirm": "Remove the date no one is booked for? It comes off your schedule.", "removeEmptyConfirm": "Remove the {n} {dates} no one is booked for? They come off your schedule.", "removedEmpty": "Removed {n} empty {dates}.", "notConfirmed": "{name} · not confirmed", "someConfirmed": "{name} · {confirmed} of {total} confirmed", "allConfirmed": "{name} · {total} booked", "booked": "{name} · booked", "invited": "Invitation sent to {who} · not confirmed yet", "upcoming": "{total} {lessons}", "capacityFloor": "{n} players are booked on {date}; the limit can’t go below {n}."}

TOLD_COPY = {"addedSeriesNotice": "{coach} added {who} to {n} {lessons} ({days}, {range})", "published": "Published.", "publishedInvitedAll": "Published. {who} was invited to all {n} {lessons}.", "publishedInvitedOne": "Published. {who} was invited.", "added": "Added {name}.", "addedTo": "Added {name} to {n} {lessons}.", "needsConfirm": "{who} needs to confirm.", "saved": "Saved.", "savedToldTime": "Saved. {who} {was} told about the new time.", "savedTold": "Saved. {who} {was} told.", "families": "{n} families"}

INVITE_COPY = {"declinedAll": "{name} declined all {n} lessons", "howPay": "How will you pay?", "waitingOne": "1 more lesson is waiting for you to confirm", "waitingMany": "{n} more lessons are waiting for you to confirm", "openNext": "Confirm the next lesson", "booked": "{n} lessons booked · {days}, {range} · {price} each.", "bookedCancelled": "({dates} cancelled)", "payBefore": "Pay {coach} {how} before each lesson.", "cardAfter": "Your card is charged after each lesson.", "confirmedMany": "{name} confirmed {n} {lessons} ({days}, {range}){paying}.", "payAnotherWay": "Pay another way", "confirmedOne": "{name} confirmed", "paidCard": "paid by card", "payingCardAfter": "card charged after the lesson", "payingDayBefore": "paying by card, charged {window} each lesson", "cardDayBefore": "Your card{card} is charged {amount} {window} each lesson.", "cardNowRest": "{date} is charged now ({amount}); the rest {window} each lesson.", "chargedOn": "Card · charged {date}", "charging": "Charging card", "pickerDayBefore": "Charged {window} each lesson", "pickerDayBeforeOne": "Charged {window} the lesson", "pickerNow": "Charged now", "bookedHeader": "{n} lessons booked", "homeGroup": "{whose} {lessons} · {days}, {range} · {n} lessons", "homeGroupAction": "Confirm", "cardSaved": "Card saved · nothing charged yet", "saveConfirmAll": "Save a card and confirm {n} lessons", "saveConfirmOne": "Save a card and confirm {date}", "saveCardText": "Save your card. Nothing is charged now. {amount} is charged {window} each lesson ({dates}).", "saveCardOne": "Save your card. Nothing is charged now. {amount} is charged on {date}.", "saveCardAfter": "Save your card. Nothing is charged now. {amount} is charged after the lesson.", "chargedNotice": "Your card was charged {amount} for {whose} lesson on {date}.", "chargedTitle": "Card charged: {title}", "formDayBefore": "Card · charged {window} each lesson (when free cancelling ends)", "declinedFamily": "Your card was declined for {whose} lesson on {when}. Update your card or pay {coach} another way.", "declinedCoach": "{payer}’s card was declined for {kid}’s lesson on {date}.", "declinedTitle": "Card didn’t go through: {title}", "noCardTitle": "Add a card: {title}", "seriesStopped": "This series has stopped, so this invite is closed.", "noCardFamily": "Add a card for {whose} lesson on {when}, or pay {coach} another way.", "noCardCoach": "{payer} has no card saved for {kid}’s lesson on {date}.", "payingCash": "paying in cash", "payingBy": "paying by {method}", "payingPackage": "paid with a package", "moreWaiting": "{n} more {are} waiting for {payer} to confirm.", "seriesLine": "{days}, {range} · {n} lessons · {price} each", "cancelOne": "Cancel {date}", "cancelAll": "Cancel all {n} lessons", "cancelAllConfirm": "Cancel all {n} lessons?", "cancelCardBack": "You get {amount} back on your card.", "cancelOutsideBack": "{coach} will send your {amount} back{how}.", "cancelPackageBack": "{n} go back on your package.", "cancelLateCard": "A {amount} late cancellation fee is charged to your card.", "cancelLateAsk": "{coach} may ask for {amount} in late cancellation fees.", "cancelNothing": "Nothing was paid, so there’s nothing to refund.", "cancelNothingPlain": "nothing was paid, so there’s nothing to refund.", "cancelTold": "{coach} will be told.", "cancelledAll": "Cancelled {n} lessons.", "cancelledMany": "{name} cancelled {n} {lessons} ({days}, {range}).", "youCancelled": "You cancelled {whose} {n} {day} lessons ({range}).", "allCancelled": "All {n} lessons cancelled ({days}, {range})", "refundingCard": "{amount} is being refunded to your card.", "noCharge": "No charge."}

ADMIT_COPY = {"button": "Admit {name}", "confirm": "{group} is full ({taken} of {limit}). Admit {name} anyway? That makes {count} {people}{pay}.", "confirmDaily": "{group} is full: the daily limit is {capacity}. Admit {name} anyway? That makes {count} on the busiest day{pay}.", "confirmOver": "{group} is full: {taken} signed up, limit {limit}. Admit {name} anyway? That makes {count} {people}{pay}.", "confirmDailyOver": "{group} is full: {taken} on the busiest day, daily limit {limit}. Admit {name} anyway? That makes {count} that day{pay}.", "pay": ", and {payer} will be asked to pay {what}", "payOrCard": "{amount} ({how}) or {card} by card", "moveFull": "{group} is full ({capacity}).{waiting} Move {name} anyway? That makes {count} {people}.", "moveFullDaily": "{group} is full: the daily limit is {capacity}.{waiting} Move {name} anyway? That makes {count} on the busiest day.", "moveFullOver": "{group} is full: {taken} signed up, limit {limit}.{waiting} Move {name} anyway? That makes {count} {people}.", "moveFullDailyOver": "{group} is full: {taken} on the busiest day, daily limit {limit}.{waiting} Move {name} anyway? That makes {count} that day.", "waitingOne": " {names} is waiting for it.", "waitingMany": " {names} are waiting for it.", "waitingCount": " {n} people are waiting for it.", "moved": "{name} moved to {group}.", "movedTold": "{payer} was told.", "movedToldPay": "{payer} was told and asked to pay {amount}.", "movedPay": "{amount} to pay for {group}{how}.", "movedNotice": "{coach} moved {kid} from {from} to {to}.", "movedFreed": "{name} got the {group} spot.", "openedYou": "A spot opened: you’re in {title}", "openedKid": "A spot opened: {kid} is in {title}", "freedPay": "{name}, who is waiting for {group}, gets the spot, and {payer} will be asked to pay {amount}.", "freedPaySelf": "{name}, who is waiting for {group}, gets the spot and will be asked to pay {amount}.", "freedOffered": "{name}, who is waiting for {group}, is offered the spot.", "freedFree": "{name}, who is waiting for {group}, gets the spot.", "freedLessonPay": "{name}, who is waiting, gets the spot, and {payer} will be asked to pay {amount}.", "freedLessonPaySelf": "{name}, who is waiting, gets the spot and will be asked to pay {amount}.", "freedLessonOffered": "{name}, who is waiting, is offered the spot.", "freedLessonFree": "{name}, who is waiting, gets the spot.", "noMoneyBack": "No money goes back.", "nothingPaidFor": "Nothing was paid for {group}, so there’s nothing to refund.", "notWaiting": "{name} isn’t on the waitlist any more.", "noticeIn": "{coach} made room for you: you’re in {title}", "noticeInKid": "{coach} made room for {kid}: {kid} is in {title}", "inTold": "{name} is in. {payer} was told.", "inLine": "{name} is in · {when}", "letIn": "{coach} let you in.", "firstInLine": "{name} is first on the waitlist. {payer} was told.", "payBy": "Pay {amount} by {when}.", "declinedTold": "{name} was told it’s a no.", "waitingNotice": "{name} is waiting for {what}.", "clash": "You already have {other} at {time} on {date}. Admit {name} anyway? You’d have two lessons at the same time.", "noticeOffered": "{coach} made room for you in {title}", "waiting": "{n} waiting", "asking": "{n} asking to join", "inNow": "{name} is in.", "untilToPay": "{name} has until {when} to pay."}

WAITLIST_COPY = {"movingInOne": "{names} is on the waitlist and will get this spot.", "movingInMany": "{names} are on the waitlist and will get these spots."}

MONEY_ROW_COPY = {"refunded": "Refunded {amount}", "refundedWithFee": "Refunded {amount} (includes the {fee} card fee)", "disputed": "Disputed", "markedPaid": "Marked paid", "markedPaidBy": "Marked paid · {method}", "sentBack": "Sent back", "sentBackBy": "Sent back by {method}"}

REFUND_RESULT_COPY = {"removed": "Removed {name}.", "card": "Refunded {amount} to their card{fee}. {base} comes out of your money. It reaches their card in 5–10 days.", "fee": " (includes the {fee} card fee)", "sendBack": "Send {payer} {amount} back{how}.", "noRefund": "No refund."}

NO_SHOW_COPY = {"confirm": "Mark {name} as a no-show? {money}, and {payer} will be told.", "cardFee": "{payer}’s card is charged {total}: your {fee} no-show fee plus the card fee", "paysFee": "{payer} still pays your {fee} no-show fee{how}", "noticeTitle": "{first} missed {title}", "noticeDirect": "No-show fee: {fee}. Pay {coach}{how}.", "noticeCard": "No-show fee: {fee}, charged to your card ({total} with the card fee).", "noticeNone": "No fee this time.", "noticeCovered": "No-show fee: {fee}, covered by what you paid.", "noticeNothingMore": "Nothing more to pay.", "noticeCardBack": "{amount} goes back to your card.", "noticePackageUsed": "The package lesson is used.", "noticePackageBack": "The lesson goes back on your package.", "noFee": "Your policy has no no-show fee, so there’s nothing to pay", "cardKept": "Per your policy you keep {fee} and {back} goes back to their card", "cardAllBack": "Your policy has no no-show fee, so all {amount} goes back to their card", "cardAllKept": "Per your policy you keep the full {amount}", "outsideKept": "Per your policy you keep {fee} and send {back} back {how}", "outsideAllBack": "Your policy has no no-show fee, so you send all {amount} back {how}", "packageUsed": "Per your policy the package lesson is used", "packageBack": "Your policy has no no-show fee, so the lesson goes back on their package", "nothingToPay": "There’s nothing to pay"}

CANCEL_COPY = {"confirm": "Cancel {title} on {date}?", "notPaid": "{name} hasn’t paid, so there’s nothing to refund.", "inviteWithdrawn": "{name}’s invite is withdrawn.", "noOnePaid": "No one has paid yet, so there’s nothing to refund.", "notPaidPlain": "not paid, so there’s nothing to refund.", "packageBackMany": "{name} gets the lessons back on their package.", "remove": "Remove {name}? {money} {who} will be told.", "removeNothing": "Nothing was paid, so there’s nothing to refund.", "removeCard": "{payer} gets {amount} back on their card.", "removeOutside": "You’ll need to send {payer} {amount} back {how}.", "removePackage": "The lesson goes back on their package.", "notPaidSome": "{names} haven’t paid, so there’s nothing to refund for them.", "cardBack": "{name} gets {amount} back on their card.", "packageBack": "{name} gets the lesson back on their package.", "outsideBack": "{name} gets {amount} back. You send it {how}.", "toldOne": "{who} will be told.", "toldMany": "{n} players will be told.", "summaryCard": "{n} get their money back on their card.", "summaryOutside": "You send {amount} back by cash, Venmo or Zelle.", "nobody": "No one is booked.", "rainOut": "Cancel all your lessons on {date}?", "rainOutAll": "Cancel all {n} lessons on {date}?", "rainOutTwo": "Cancel both lessons on {date}?", "rainOutOne": "Cancel your lesson on {date}?", "rainOutLater": "Cancel your lessons later on {date}?", "done": "Cancelled {count}.", "told": "{count} {was} told.", "noneTold": "No one was booked."}

DAY_CANCEL_COPY = {"told": "{count} will be told.", "noOneTold": "No one is booked, so no one needs to be told.", "cardFull": "{count} who paid by card {get} a full refund.", "cardDay": "{count} who paid by card {get} their money for the day back.", "cardMixed": "{count} who paid by card {get} their money back.", "direct": "You’ll refund {count} who paid by {methods} yourself.", "noOne": "No one booked", "nothing": "There’s nothing left to cancel that day.", "defaultReason": "Rained out", "done": "Cancelled {what}. {told}", "toldDone": "{count} {was} told."}

MARK_PAID_COPY = {"button": "Mark paid", "gotIt": "Got it", "notYet": "Not yet", "notArrived": "Not arrived yet", "cardFailed": "Card didn’t go through", "done": "Marked paid", "undo": "Undo", "undone": "Back to not paid", "nothing": "There’s nothing to undo.", "expired": "It’s been more than 10 minutes, so this can’t be undone here.", "blocked": "Something else happened to this money since, so it can’t be undone."}

REMOVE_COPY = {"told": "{name} removed. {payer} was told.", "sendBack": "{name} removed. Send {payer} {amount} {how}; it’s on Money.", "cardBack": "{name} removed. {amount} is going back to their card."}

MINE_COPY = {"signedUp": "Signed up", "notPaid": "{amount} not paid"}

SESSION_STATUS_COPY = {"cancelled": "Cancelled"}

REFUND_REASON_COPY = {"You removed them": "Removed by you", "toSend": "{amount} to send back {how}"}

RECEIPT_COPY = {"refunded": "{amount} refunded"}

HOLD_COPY = {"held": "You didn’t finish paying. Your spot is held until {time}.", "payNow": "Pay", "payToKeep": "Pay {amount} by card to keep {whose} (until {time}).", "saveToKeep": "Save a card to keep {whose} (until {time}). Nothing is charged now.", "saveCard": "Save card", "your": "your spot", "kids": "{kid}’s spot", "several": "{names}’s spots", "letGo": "Let go", "letGoDone": "Done. The spot is free for someone else.", "notHeld": "This spot isn’t held any more."}

ORDER_COPY = {"players": "{players} · {amount}", "playersEach": "{players} · {amount} ({each} each)", "bookedTitle": "You’re booked: {title}", "bookedBody": "{players} · {when}.", "coachBookedTitle": "{players} booked", "coachBookedBody": "{title}, {when}. Booked by {payer}.", "signedUpTitle": "You’re signed up: {title}", "signedUpBody": "{players} · {option}.", "coachSignedUpTitle": "{players} signed up for {title}", "coachSignedUpBody": "Signed up by {payer}.", "sentTitle": "{payer} says they sent {amount} by {method} for {players}", "sentBody": "{title}. Check your {method} and mark it paid.", "refundedTitle": "Refunded: {title}", "refundedBody": "The spots were taken before your payment finished, so we refunded you in full.", "spotsGoneBody": "The spots were taken before you finished, so nothing was booked.", "droppedTitle": "Refunded: {name}’s spot", "droppedBody": "{name} was cancelled before your payment went through, so we refunded their part ({amount}).", "needsApproval": "{coach} has to OK {name} for this. Book {name} on their own.", "notEligible": "{name}: {reason}", "alreadyBooked": "{name} is already booked for this.", "notEnoughSpots": "Only {n} spots left, so there isn’t room for everyone you picked.", "notEnoughSpotsOne": "Only 1 spot left, so there isn’t room for everyone you picked.", "noneLeft": "It’s full, so there isn’t room for everyone you picked.", "and": " and ", "notWeekly": "This one isn’t weekly, so it can’t repeat.", "noDates": "There are no lessons left before that date.", "needsOkFirst": "{name} needs {coach}’s OK first. Ask for {name}, or book the others without {name}.", "alreadyOn": "{name} is already booked on {dates}.", "isBooked": "{names} is booked.", "areBooked": "{names} are booked.", "isBookedFor": "{names} is booked for {n} lessons.", "areBookedFor": "{names} are booked for {n} lessons.", "payNow": "Complete payment to confirm your spots.", "saveCard": "Save a card to confirm. You’ll be charged the day before each lesson.", "isWaiting": "{names} is on the waitlist{dates}.", "areWaiting": "{names} are on the waitlist{dates}.", "onDates": " for {n} of the dates", "askedOne": "{names} needs {coach}’s OK, so we’ve asked {coach}.", "askedMany": "{names} need {coach}’s OK, so we’ve asked {coach}.", "askIneligible": "{names} can’t join: {reason}. Book {others} only?", "askFull": "No spot for {names}. Book {others} and put {names} on the waitlist?", "askFullSomeDates": "Some dates are full for {names}. Book the rest and put {names} on the waitlist for those?", "askAllFull": "It’s full. Put {names} on the waitlist?", "askNeedsOk": "{names} needs {coach}’s OK. Book {others} and ask {coach} about {names}?", "book": "Book", "bookName": "Book {name}", "joinWaitlist": "Join waitlist", "repeatLine": "Every {weekday} until {until} · {n} lessons", "spotOpenedFor": "A spot opened in {title} for {names}", "spotsOpenedFor": "Spots opened in {title} for {names}", "takeBy": "{when}. Take it by {keepBy}.", "takeThemBy": "{when}. Take them by {keepBy}.", "youreIn": "{when}. You’re in.", "stillWaitingOne": "{names} is still on the waitlist.", "stillWaitingMany": "{names} are still on the waitlist."}

CLAIMS_COPY = {"waitingConfirm": "You told {coach} you paid. Waiting for {coach} to confirm.", "title": "To confirm · {n}", "says": "Says they sent {amount} by {method}", "claimBack": "{name} says {amount} was sent by {method}. You’ll be asked if it arrived.", "gotIt": "{coach} got your {amount} by {method} for {what}.", "question": "{payer}’s {amount} by {method} for {what}.", "forLesson": "{kid}’s lesson on {date}", "forOwnLesson": "the lesson on {date}", "forEvent": "{kid}’s {title}", "yes": "Yes, I got it", "no": "No, it never came", "gotSendBack": "Recorded. Send {payer} {amount} back by {method}; it’s on Money.", "gotKept": "Recorded. Nothing goes back under your policy.", "noMessage": "Noted. {payer} was told there’s nothing to send back.", "alreadyAnswered": "Already answered.", "neverCameTitle": "About your payment: {title}", "neverCameFamily": "{coach} didn’t get your {amount}, so there’s nothing to send back. If you did send it, message {coach}.", "gotTitle": "About your payment: {title}", "messageCoach": "Message {coach}", "gotFamilyAll": "{coach} got your {amount} and will send it back {how}.", "gotFamilyBack": "{coach} got your {amount} and will send {back} back {how}.", "gotFamilyKept": "{coach} got your {amount}.", "checking": "{coach} is checking that your {amount} arrived. If it did, {coach} sends it back {how}.", "checkingPart": "{coach} is checking that your {amount} arrived. If it did, {coach} sends {back} back {how}.", "checkingKept": "{coach} is checking that your {amount} arrived.", "pendingFamily": "{coach} will check that your {amount} arrived, then send {back} back.", "pendingFamilyKept": "{coach} will check that your {amount} arrived.", "pendingCoach": " {name} says they sent {amount} by {method}. Answer on Money.", "checksTitle": "Did these payments arrive?"}

TO_PAY_COPY = {"title": "To pay · {items} · {amount}", "cash": "Pay {coach} in cash", "by": "Pay {coach} by {method}", "byCard": "Pay by card", "plain": "Pay {coach}", "payBy": "Pay by {when}", "wasDue": "Was due {when}", "bringCash": "Bring {amount} cash to the lesson ({when})", "bringCashCamp": "Bring {amount} cash on {when}", "heldUntil": "Held until {time}", "orCard": "{amount} by {ways}, or {card} by card", "notArrived": "{coach} says it hasn’t arrived", "nothingNow": "Nothing to pay now", "waitingConfirm": "Waiting for {coach} to confirm your {amount}", "bringCashOn": "Bring {amount} cash on {when}"}

PAID_FIX_COPY = {"change": "Change how they paid", "notPaid": "Mark not paid", "notPaidConfirm": "Mark {what} as not paid? {name} isn’t told now.", "notPaidConfirmReminders": "Mark {what} as not paid? {name} isn’t told now; the usual payment reminders will go out.", "changed": "Changed to {method}.", "markedNotPaid": "Back to not paid.", "notOutside": "Only a payment you marked paid can be changed here.", "sentBack": "You already sent money back for this, so it can’t be changed.", "goingBack": "Money is set to go back for this, so it can’t be changed."}

MONEY_FATE_COPY = {"notPaidYet": "Not paid yet", "movedTo": "Moved to {label}", "refunded": "Refunded {amount}", "sentBack": "{amount} sent back", "toSendBack": "{amount} to send back{how}", "refundedWithFee": "Refunded {amount} ({base} + {fee} card fee)"}

PAYMENT_REMINDER_COPY = {"notYet": "You can send a reminder once free cancelling has ended.", "title": "Payment reminder: {title} on {date}", "body": "{player} · {date} · {amount}.", "payByCard": "Pay by card here, or pay {coach} another way.", "payDirectly": "Please pay {coach}.", "checkPayment": "Please check your payment to {coach}.", "sendReminder": "Send reminder", "remindedToday": "Reminded today", "reminded": "Reminded {when}", "againAt": "You can remind them again at {time}.", "againOn": "You can remind them again on {date} at {time}."}

ERROR_REASONS = {"invalid_input": "Check this field.", "body_not_json": "Request body must be JSON.", "price_required": "Add a price, or make it free.", "undo_expired": "It’s been more than 10 minutes, so this can’t be undone here.", "undo_blocked": "Something else happened to this money since, so it can’t be undone.", "phone_not_verified": "Verify your mobile number to continue.", "invalid_phone": "Enter a valid mobile number.", "no_account": "There’s no account with this number. Go back and enter it to make one.", "wrong_password": "That number and password don’t match.", "weak_password": "Use at least 8 characters.", "common_password": "That password is too easy to guess. Pick another one.", "not_adult": "You must be 18 or older. A parent or guardian can add players under 18.", "nothing_picked": "Pick at least one.", "kids_required": "Add each child you book for.", "guardian_consent_required": "Confirm you’re their parent or legal guardian.", "own_session": "This is your own lesson time, so you can’t book it.", "not_enough_spots": "There aren’t enough spots for everyone you picked.", "resend_too_soon": "Wait a few seconds before asking for another code.", "sms_unavailable": "We can’t send text messages right now. Please try again later.", "rate_limited": "Too many tries. Please wait a bit and try again.", "code_wrong": "That code isn’t right.", "code_expired": "That code has expired. Send a new one.", "too_many_attempts": "Too many wrong codes. Send a new one.", "code_locked": "Too many wrong codes for this number. Try again tomorrow.", "no_code": "Send a code to this number first.", "about_me_too_long": "Keep your intro to 500 characters or fewer.", "about_me_invalid": "Your intro has a character we can’t save. Remove it and try again.", "proof_invalid": "For your security, verify it’s you again to change your password.", "proof_expired": "That verification expired. Verify it’s you again.", "no_password": "This account has no password yet. Use a text code to verify it’s you.", "lesson_not_completed": "You can edit this once the lesson is over.", "hitting_no_progress": "Paid hitting doesn’t have a focus, notes or levels.", "note_too_long": "Keep the note to 2,000 characters or fewer.", "note_invalid": "The note has a character we can’t save. Remove it and try again.", "identity_conflict": "This email or phone is already used by another account. Sign in with your mobile number instead.", "sign_in_required": "Sign in to book. It takes a minute with your mobile number.", "booking_other_account": "This booking belongs to another account. Sign in with the mobile number or email it was booked with.", "rating_or_tier_missing": "Add a rating or level to this player’s profile first.", "rating_or_tier_required": "A player needs a rating or a level. Add another before removing this one.", "rating_required": "This needs a rating in the right range.", "tier_required": "This is for players at the listed levels.", "tier_juniors_only": "Red, orange and green ball are for juniors.", "tier_with_rating": "A level is only for players without a rating.", "level_required": "Add your rating or level to continue.", "setup_required": "Finish setting up your account to continue.", "session_expired": "You were signed out. Please sign in again.", "auth_unavailable": "We can’t send text messages right now. Try again in a moment.", "reauth_required": "For your security, sign in again, then change your mobile number.", "phone_changed": "Your mobile number changed. Start again.", "cannot_skip_level": "You’ve booked as a player before, so add your rating or level.", "not_provider": "Set up your coaching profile first.", "not_coach": "Only coaches can create camps and tournaments.", "safety_required": "Camps and tournaments for juniors need your safety check first.", "creator_only": "Only the organizer can change this.", "creatorNamed": "Only {name} can change this.", "not_allowed": "That isn’t possible right now.", "schedule_invalid": "Check the dates and times.", "schedule_empty": "That schedule has no days.", "price_invalid": "Check the prices.", "option_invalid": "Check the groups and prices.", "option_in_use": "People already signed up for that one.", "level_invalid": "Check the level range.", "age_invalid": "Check the age range.", "capacity_below_taken": "More people are signed up than that.", "free_locked": "This can’t switch between free and paid once people have signed up.", "day_cancelled": "That day was cancelled.", "contact_required": "Enter an email or a mobile number.", "already_host": "They’re already invited.", "not_available": "Not available yet.", "division_invalid": "Check the division settings.", "division_locked": "Singles or doubles can’t change once people have signed up.", "partner_invalid": "That partner link isn’t valid any more.", "partner_taken": "That player already has a partner.", "pair_invalid": "Those two can’t be paired.", "not_paired": "This player has no partner.", "draw_made": "The draw is made, so entries and pairs are set.", "draw_published": "The draw is published.", "unpaired_entries": "Pair everyone before making the draw.", "too_few_entries": "A draw needs at least two entries.", "no_draw": "Make the draw first.", "seeds_invalid": "List every entry exactly once.", "score_invalid": "Check the score.", "match_not_ready": "Both sides have to be known first.", "next_match_played": "The next match already has a result; clear that first.", "nothing_owed": "This is already paid.", "reminded_today": "You can send one reminder a day.", "start_passed": "Pick a time that hasn’t passed yet.", "lesson_started": "This lesson has already started.", "not_waiting": "They aren’t on the waitlist any more.", "coach_cannot_take_cards": "This coach doesn’t take cards. Pay them another way.", "price_too_high": "That price looks too high.", "session_started": "This has started, so it can’t be changed.", "session_ended": "This has ended, so it can’t be cancelled.", "venmo_handle_invalid": "Enter your Venmo username, like @alex-rivera.", "zelle_contact_invalid": "Enter the email or mobile number your Zelle uses.", "image_too_large": "This image is too large. Use a screenshot under 3 MB.", "image_invalid": "We couldn’t read this image. Use a PNG or JPEG.", "qr_not_found": "We couldn’t find a QR code in this image.", "qr_wrong_kind": "This QR code is for the other app.", "method_in_use": "Something you offer still takes this. Remove it there first.", "method_required": "Choose how you’ll pay.", "ledger_month_too_large": "That month has too many payments to show at once. Try again later.", "method_not_accepted": "That way of paying isn’t offered here.", "no_payment_method": "Choose at least one way to get paid.", "method_not_set_up": "Set this up in How you get paid first.", "not_marked_sent": "They haven’t said they paid yet.", "entries_paying": "Some entries are still paying or deciding on an offered spot.", "phone_not_supported": "Only US and Canada mobile numbers are supported for now.", "already_registered": "Already signed up for that one.", "not_confirmed": "Only a confirmed sign-up can switch. Cancel it and sign up again instead.", "refund_required": "Choose how much money they get back.", "organizer_only": "Only the organizer can change this."}

EVENT_COPY = {"messageGroup": "Message group", "managePlayers": "Manage players", "cohostNotCoach": "Co-hosts need to be coaches on Vamoverse.", "ageOnDec31": "{age} on Dec 31", "movedTo": "Moved to {option}", "waiverSigned": "Waiver signed", "noPhotosJunior": "No photos, please (parent’s choice)", "noPhotos": "No photos, please", "notPaidYet": "{amount} not paid yet", "notPaidTile": "Not paid yet", "holding": "Paying now", "signedUp": "Signed up", "waitlist": "Waitlist", "full": "Full", "spotsLeft": "{n} left", "waiting": "{n} waiting", "register": "Register", "registerAndPay": "Register and pay", "registering": "Registering…", "registerBelowPaired": "{partner} invited you to play {option} with them. Register below and you’ll be paired.", "partnerLinkGone": "That partner link isn’t valid any more. You can still register and ask to be paired."}

PAY_HOW_COPY = {"title": "How you get paid", "intro": "Your Venmo, Zelle and cash details. Only people paying you see these, on their booking.", "venmoTitle": "Venmo", "venmoHandleLabel": "Venmo username", "venmoHandlePlaceholder": "@your-venmo-name", "venmoQrLabel": "Venmo QR code (optional)", "venmoQrHelp": "In Venmo, tap your QR code, take a screenshot, and upload it here.", "zelleTitle": "Zelle", "zelleQrLabel": "Zelle QR code", "zelleQrHelp": "In your bank app, open Zelle, show your QR code, take a screenshot, and upload it here.", "zelleContactLabel": "Zelle email or mobile (optional)", "uploadQr": "Upload QR code", "replaceQr": "Replace QR code", "removeQr": "Remove", "qrSaved": "QR code saved", "save": "Save", "saved": "Saved", "cardTitle": "Card", "cardConnected": "Card payments are on. Players pay the card fee.", "cardNotConnected": "Set up card payments to take cards.", "cashNote": "Tap Mark paid when you get cash.", "takesCash": "I take cash", "lastMethod": "Keep at least one way to get paid."}

PAY_COPY = {"total": "Total", "pickWho": "Pick who’s playing", "howToPay": "How to pay", "payWithVenmo": "Pay with Venmo", "payWithZelle": "Pay with Zelle", "payByCard": "Pay by card", "showQr": "Show QR code", "hideQr": "Hide QR code", "saveQr": "Save QR code", "zelleHelp": "Open your bank app → Zelle → scan the code or paste the details.", "zelleContact": "Zelle email or mobile", "venmoHandle": "Venmo username", "amount": "Amount", "note": "Note", "payTo": "Pay {coach}", "cashLine": "Pay {coach} in cash", "sentButton": "I’ve sent it", "sentWith": "I’ve sent it by {method}", "sentNote": "You told {coach} you paid {amount} by {method}.", "notReceived": "{coach} says it hasn’t arrived yet", "feeLine": "+ {fee} card fee", "noFee": "No fee", "processingFee": "Card fee", "copy": "Copy", "copied": "Copied", "sentClaim": "Says they sent {amount} by {method} · {when}", "notReceivedButton": "Not yet", "notReceivedConfirm": "Tell {player} the money hasn’t arrived?", "notReceivedDone": "We told {player} it hasn’t arrived.", "markPaidButton": "Mark paid", "markPaidConfirm": "Mark {name}’s {amount} paid? How did they pay?", "markPaidConfirmFor": "Mark {name}’s {amount} for {what} paid? How did they pay?", "qrLabel": "{coach}’s {method} QR code", "paidWith": "Paid · {method}", "claimRefundDirect": "send {amount} back", "claimAskBack": "Ask {coach} for {amount} back.", "sentWaiting": "Waiting for {coach} to confirm.", "cardStillProcessing": "Your card payment is still processing.", "refundSentButton": "Sent back", "refundSentYes": "Yes, sent", "paidLine": "Paid {amount}", "cardOnFileTitle": "Card on file", "cardOnFileHelp": "Used for lessons and camps you pay by card. It’s only charged for something you booked.", "signedUpPaid": "You’re signed up · Paid {amount}", "refundedLine": "{amount} refunded", "refundSentNote": "{coach} says they sent your {amount} back.", "toRefundTitle": "Money to send back", "toRefundHelp": "Send this back by Venmo, Zelle or cash, then tap Sent back. We’ll tell the family.", "paymentHeld": "Payment is held for review.", "paymentHeldDetail": "Charges are paused while this payment is under review. Nothing is refunded automatically.", "paymentReviewTransferred": "Payment under review.", "paymentReviewTransferredDetail": "This payment was already collected. It stays under review; nothing is refunded automatically."}

MONEY_LINE_LABELS = {"collected": "Money in", "refunded": "Given back", "refundedDirect": "Also given back by Venmo, Zelle or cash", "platformFees": "Vamoverse fee", "platformFeesPct": "Vamoverse fee ({pct}% of card payments)", "platformFeesPro": "Vamoverse fee (Pro: none)", "net": "You keep", "disputed": "Disputed with their bank", "paidOutside": "Paid by cash, Venmo or Zelle", "paidOutsideCount": "{n} paid by cash, Venmo or Zelle: {amount}", "sessionsTaught": "{n} lessons taught", "sessions": "Lessons", "eventDays": "Camp and tournament days", "last30Days": "Last 30 days", "downloadCsv": "Download CSV"}

AUTH_COPY = {"currentPasswordWrong": "That password isn’t right.", "title": "Sign in or sign up", "subtitle": "Enter your mobile number. New here? We’ll text you a code to make your account.", "phoneLabel": "Mobile number", "phonePlaceholder": "(555) 010-0123", "continue": "Continue", "working": "Please wait…", "passwordTitle": "Welcome back", "stepPassword": "Enter your password", "stepCode": "Enter the code we texted to {phone}", "passwordLabel": "Password", "signIn": "Sign in", "textCode": "Text me a code instead", "forgot": "Forgot password?", "changeNumber": "Change number", "codeTitle": "Enter the code", "codeSentTo": "We texted a 6-digit code to {phone}.", "codeLabel": "6-digit code", "verify": "Continue", "checking": "Checking…", "resend": "Send again", "resendIn": "Send again in {seconds}s", "setPasswordTitle": "Set a password", "resetPasswordTitle": "Set a new password", "setPasswordWhy": "You’ll use your number and this password to sign in.", "newPasswordLabel": "Password", "passwordRule": "At least 8 characters.", "tryAgainIn": "Too many tries. Try again in {wait}.", "triesLeft": "{n} {tries} left before a 1-hour pause.", "currentPasswordNeeded": "Enter your current password.", "savePassword": "Save password", "passwordChanged": "Password changed", "signInAgain": "Sign in again", "signOut": "Sign out", "signInShort": "Sign in", "signInToSee": "Sign in to see this.", "devHint": "Development: no text is sent and the code is always 000000."}

COACH_SETUP_COPY = {"title": "Get ready for your first booking", "getPaidTitle": "How you get paid", "getPaidText": "Card, Venmo, Zelle or cash. Pick the ones you take.", "getPaidDone": "You take {methods}.", "getPaidAction": "Set up", "firstLessonTitle": "Add your first lesson time", "firstLessonText": "A private lesson, a group, or paid hitting. Families book from your page.", "firstLessonDone": "Done.", "firstLessonAction": "Add a lesson time", "shareTitle": "Share your link", "shareText": "Send it to the people you coach, or post it anywhere.", "shareAction": "Share", "shareMessage": "Book tennis on Vamoverse: {url}", "shareLabel": "Share my link", "flowTitle": "Get ready for bookings", "offerTitle": "What you offer", "offerText": "Your private lesson length and price. A price for groups of up to four players is optional.", "offerHittingText": "Your hitting session length and price.", "hoursTitle": "Bookable hours", "hoursText": "The weekly times players can book, and where you play.", "payTitle": "How you get paid", "payText": "Card, Venmo, Zelle or cash. Pick at least one.", "cancelTitle": "Cancel rule", "cancelText": "Free to cancel until {hours} hours before.", "pageTitle": "Your page", "pageText": "A photo, a short bio and your certifications.", "notReady": "{coach} isn’t taking bookings yet."}

HOURS_COPY = {"endAfterStart": "The end time has to be after the start.", "overlap": "These hours overlap. Change one of them.", "untilAfterStart": "Repeat until has to be after the first day.", "busy": "Busy", "exceptionsAttached": "These hours have saved one-time changes. Change those first.", "weekly": "Every week"}

BOOKING_COPY = {"coachBusy": "{coach} isn’t free then. Pick another time.", "inviteDone": "Confirmed.", "howWillYouPay": "How will you pay?", "methodChanged": "You’ll pay by {method}.", "payByTitle": "You’re booked · pay {coach} by {when}", "bookedWithCoach": "{child} is booked with {coach} · {when}", "claimPendingTitle": "Waiting for {coach} to confirm", "amountChangedRefund": "The amount changed before your payment went through, so we refunded it in full. {amount} is still to pay.", "sharedOne": "Shared with 1 other family", "sharedMany": "Shared with {n} other families", "claimPending": "You told {coach} you paid {amount} by {method}.", "waitCard": "#{n} on the waitlist. If a spot opens, we’ll text you and you’ll have {window} to pay {amount}.", "waitDirect": "#{n} on the waitlist. If a spot opens, we’ll book you and text you; then pay {coach} {amount} {how}.", "waitFree": "#{n} on the waitlist. If a spot opens, we’ll book you and text you.", "waitEnds": "The waitlist closes when it starts ({when}).", "requestSoon": "{coach} will answer soon.", "requestPay": "If {coach} says yes, pay {amount} by {when}.", "requestCard": "If {coach} says yes, you’ll pay {amount} by card.", "payByBody": "Please pay by {when}.", "declinedTitle": "Card didn’t go through · {amount} to pay", "declinedBody": "Pay {amount} with another card, or pay {coach} another way.", "payByDay": "Pay by {when}.", "wasDueDay": "Was due {when}.", "movedFree": "{coach} moved this lesson, so cancelling is free.", "movedFreeCoach": "Free because you moved it.", "movedFreeCard": "Free because you moved it; {amount} refunded to {payer}’s card.", "inviteDoneSpan": "Confirmed · {span}", "inviteWithdrawn": "{coach} withdrew this invitation.", "cancelOne": "Cancel {whose} {noun} on {date}? {money}", "packagePaid": "Prepaid", "signInToBook": "Sign in to book. New here? It takes a minute with your mobile number.", "signInButton": "Sign in to book", "signedOutNote": "You’ll make an account next.", "confirmBy": "Confirm by {when}", "confirmAll": "Confirm all {n} lessons", "confirmOne": "Confirm {date} only"}

TIERS = ("red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced")

JUNIOR_TIERS = ["red_ball", "orange_ball", "green_ball"]

TIER_LABELS = {"red_ball": "Red ball", "orange_ball": "Orange ball", "green_ball": "Green ball", "new": "New to tennis", "beginner": "Beginner", "advanced_beginner": "Advanced beginner", "intermediate": "Intermediate", "advanced": "Advanced"}

SKILLS = ("forehand", "backhand", "serve", "return", "volley", "footwork", "strategy", "mental")

PROGRESS_COPY = {"title": "Progress", "skills": {"forehand": "Forehand", "backhand": "Backhand", "serve": "Serve", "return": "Return", "volley": "Volley", "footwork": "Footwork", "strategy": "Strategy", "mental": "Mental"}, "tiers": ["New", "Learning", "Solid", "Strong", "Excellent"], "noLevel": "No level yet", "setBy": "{name} · {date}", "countNone": "No lessons yet", "countOne": "1 lesson", "countMany": "{n} lessons", "focusTitle": "Focus", "usualFocusTitle": "Usual focus", "tagsTitle": "What you worked on", "noFocus": "No focus set", "usualFocusSaved": "Saved. {n} upcoming lessons use it.", "usualFocusSavedOne": "Saved. 1 upcoming lesson uses it.", "usualFocusSavedNone": "Saved. New lessons will use it."}

RATING_SYSTEM_LABELS = {"utr_singles": "UTR", "utr_doubles": "UTR doubles", "ntrp": "NTRP", "wtn": "WTN"}

RATING_SOURCE_LABELS = {"utr_profile_linked": "UTR profile linked", "self_reported": "self-reported"}

LEDGER_COPY = {"toPay": "To pay", "inclFee": " (includes {fee} card fee)", "waitingForPayment": "Waiting for payment", "iSent": "You paid {amount} · waiting for {person}", "packWaiting": "Waiting for {coach} to confirm payment · {lessons} locked", "sentWaiting": "Sent by {method} · waiting for you", "received": "Received", "paidByCard": "Paid by card", "paidAtCourt": "Paid at court", "paidBy": "Paid by {method}", "refundReceived": "Refund received", "refundSent": "Refund sent", "reportedPaid": "{person} says they paid {amount}", "refundTo": "Refund to {person}", "refundedBy": "{person} refunded {amount}", "refunded": "Refunded"}

GET_PAID_COPY = {"notSet": "Not set", "qrOnly": "QR code only", "payoutsConnected": "Payouts connected", "payoutsNotConnected": "Payouts not connected", "on": "On", "off": "Off"}

DEFAULT_TIME_ZONE = "America/Los_Angeles"

EVENT_KIND_LABELS = {"camp": "Camp", "match": "Tournament"}

EVENT_STATUS_LABELS = {"draft": "Draft", "published": "Open", "cancelled": "Cancelled", "completed": "Finished"}

REGISTRATION_STATUS_LABELS = {"confirmed": "Signed up", "held": "Paying", "offered": "Spot offered", "waitlisted": "Waitlist", "cancelled": "Cancelled", "withdrawn": "Withdrawn", "declined": "Declined", "expired": "Expired"}

DRAW_LINK_LABELS = {"none": "Run the draw", "draft": "Finish the draw", "published": "See the draw"}

ATTEND_COPY = {"signedUp": "Signed up", "held": "Held until {time} · finish paying", "age": "{name} is {age}. This {what} is for ages {range}.", "andUp": "{min} and up", "andUnder": "{max} and under"}

OPTION_SEATS_COPY = {"left": "{n} spot left|{n} spots left", "full": "Full", "fullWaiting": "Full · {n} waiting", "fullJoin": "Full, join the waitlist"}

APP_ROUTES: list[AppRoute] = [{"pattern": "/", "screen": "home", "target": "native", "public": True}, {"pattern": "/login", "screen": "signIn", "target": "native", "public": True, "query": ["next", "step"]}, {"pattern": "/onboarding", "screen": "onboarding", "target": "native", "query": ["next"]}, {"pattern": "/level", "screen": "levelGate", "target": "native", "query": ["next"]}, {"pattern": "/today", "screen": "today", "target": "native", "query": ["package"]}, {"pattern": "/calendar", "screen": "calendar", "target": "native", "query": ["view", "date", "who"]}, {"pattern": "/calendar/week/:start", "screen": "calendarWeek", "target": "native"}, {"pattern": "/lessons", "screen": "lessons", "target": "native"}, {"pattern": "/hitting", "screen": "hitting", "target": "native"}, {"pattern": "/sessions", "screen": "sessions", "target": "native"}, {"pattern": "/students", "screen": "students", "target": "native"}, {"pattern": "/invite", "screen": "invite", "target": "native"}, {"pattern": "/find", "screen": "find", "target": "native", "public": True, "query": ["type", "area", "q"]}, {"pattern": "/p/:slug", "screen": "provider", "target": "native", "public": True, "query": ["invite", "from"]}, {"pattern": "/q/:code", "screen": "qrConnect", "target": "native", "public": True}, {"pattern": "/s/:id", "screen": "session", "target": "native", "public": True, "query": ["cancelled", "players"]}, {"pattern": "/series/:id", "screen": "series", "target": "native", "public": True}, {"pattern": "/b/:id", "screen": "booking", "target": "native", "public": True, "query": ["t", "paid", "from"]}, {"pattern": "/schedule", "screen": "schedule", "target": "native", "query": ["week"]}, {"pattern": "/sessions/detail", "screen": "sessionDetail", "target": "native", "query": ["side", "session", "booking", "filter"]}, {"pattern": "/sessions/:id", "screen": "sessionManage", "target": "native", "query": ["from"]}, {"pattern": "/offerings/new", "screen": "offeringNew", "target": "native", "query": ["kind", "date", "time", "for"]}, {"pattern": "/lessons/new", "screen": "lessonNew", "target": "native", "query": ["date", "time"]}, {"pattern": "/offerings/:id", "screen": "offering", "target": "native"}, {"pattern": "/crew", "screen": "crew", "target": "native", "query": ["q"]}, {"pattern": "/crew/:id", "screen": "student", "target": "native"}, {"pattern": "/events", "screen": "hosting", "target": "native", "query": ["scope", "kind"]}, {"pattern": "/events/new", "screen": "eventNew", "target": "native", "query": ["kind", "date"]}, {"pattern": "/events/:id/edit", "screen": "eventEdit", "target": "native"}, {"pattern": "/events/:id/days/:dayId", "screen": "eventAttendance", "target": "native"}, {"pattern": "/events/:id", "screen": "eventManage", "target": "native", "query": ["tab"]}, {"pattern": "/e/:id/draws/:optionId", "screen": "eventDraw", "target": "native", "public": True}, {"pattern": "/e/:id", "screen": "event", "target": "native", "public": True, "query": ["option", "partner", "players"]}, {"pattern": "/r/:id", "screen": "registration", "target": "native", "query": ["t", "paid"]}, {"pattern": "/money", "screen": "money", "target": "native", "query": ["month", "returned"]}, {"pattern": "/messages", "screen": "messages", "target": "native"}, {"pattern": "/messages/new", "screen": "newChat", "target": "native"}, {"pattern": "/messages/requests/:requestId", "screen": "connectionRequest", "target": "native"}, {"pattern": "/messages/:id/info", "screen": "conversationInfo", "target": "native"}, {"pattern": "/messages/:id", "screen": "conversation", "target": "native"}, {"pattern": "/people/:playerId", "screen": "person", "target": "native", "query": ["from"]}, {"pattern": "/players/:userId", "screen": "player", "target": "native"}, {"pattern": "/notifications", "screen": "notifications", "target": "native"}, {"pattern": "/me", "screen": "settings", "target": "native"}, {"pattern": "/settings", "screen": "settings", "target": "native"}, {"pattern": "/settings/account", "screen": "settingsAccount", "target": "native"}, {"pattern": "/settings/family", "screen": "settingsFamily", "target": "native", "query": ["welcome"]}, {"pattern": "/settings/business", "screen": "settingsBusiness", "target": "native", "query": ["welcome"]}, {"pattern": "/me/public-page", "screen": "publicPageEdit", "target": "native"}, {"pattern": "/me/my-page/edit", "screen": "myPageEdit", "target": "native"}, {"pattern": "/me/public", "screen": "publicPage", "target": "native"}, {"pattern": "/me/prices", "screen": "prices", "target": "native"}, {"pattern": "/me/cancel-rules", "screen": "cancelRules", "target": "native"}, {"pattern": "/settings/payments", "screen": "settingsPayments", "target": "native"}, {"pattern": "/settings/calendar", "screen": "settingsCalendar", "target": "native"}, {"pattern": "/settings/coaching/courts", "screen": "coachingCourts", "target": "native"}, {"pattern": "/settings/coaching/courts/:id/rename", "screen": "renameCourt", "target": "native"}, {"pattern": "/settings/coaching/gap", "screen": "coachingGap", "target": "native"}, {"pattern": "/settings/payouts", "screen": "settingsPayouts", "target": "native", "query": ["refresh", "returned", "subscribed", "canceled"]}, {"pattern": "/settings/getting-paid", "screen": "settingsGettingPaid", "target": "native"}, {"pattern": "/admin", "screen": "safari", "target": "safari", "public": True}, {"pattern": "/privacy", "screen": "safari", "target": "safari", "public": True}, {"pattern": "/terms", "screen": "safari", "target": "safari", "public": True}, {"pattern": "/oauth/consent", "screen": "safari", "target": "safari", "public": True}]

CALENDAR_KIND_LABELS = {"lesson": "Lesson", "group_lesson": "Group lesson", "hitting": "Paid hitting", "camp": "Camp", "tournament": "Tournament", "booking": "Your booking"}

COACH_CALENDAR_COPY = {"courts": "Courts", "gap": "Time between lessons", "gapOption": "{n} min", "gapSaved": "Saved.", "gapUnconfirmed": "Couldn’t confirm that change. Your current setting is shown.", "gapUnavailable": "Couldn’t load this setting. Try again in a moment.", "gapCheck": "Check again", "gapSessionChanged": "Your session changed. Go back to Calendar and open this again.", "gapBack": "Calendar", "cancelledBy": "{name} cancelled", "cancelledLateBy": "{name} cancelled late", "cancelledLate": "Cancelled late", "noEndDate": "no end date", "today": "Today · {date}", "tomorrow": "Tomorrow · {date}", "nothingToday": "Nothing on today.", "nothingTomorrow": "Nothing on tomorrow.", "free": "Free", "thisWeek": "This week · {range}", "nextWeek": "Next week · {range}", "lastWeek": "Last week · {range}", "nothingBooked": "Nothing booked", "notBookedYet": "Not booked yet: {counts}", "noSignUps": "{title} (no sign-ups yet)", "noOneBooked": "No one booked yet", "notConfirmed": "not confirmed", "invitedWho": "invited · not confirmed yet", "offeredWho": "Spot offered", "cancelled": "Cancelled", "paidTag": "Paid", "prepaidTag": "Prepaid", "bookCourt": "Book a court", "seeThisWeek": "See this week", "earlierWeeks": "Earlier weeks", "todayAndTomorrow": "Today & tomorrow", "byWeek": "By week", "nothingComingUp": "Nothing coming up."}

COACH_TAB_LABELS = {"calendar": "Calendar", "lessons": "Lessons", "hitting": "Paid hitting", "events": "Camps & tournaments", "money": "Money"}

COACH_ADD_LABELS = {"lesson": "Add a lesson", "group": "Add a group lesson", "hitting": "Add paid hitting times", "camp": "New camp", "tournament": "New tournament"}

COACH_MENU_LABELS = {"settings": "Settings", "gettingPaid": "How you get paid", "calendarSync": "Calendar sync"}

MONEY_NOTICE = "Set up card payments to take cards and sell packages"

CALENDAR_LIST_COPY = {"all": "All", "teach": "I teach", "paidHitting": "Paid hitting", "nothingToday": "Nothing today.", "nothingOnDay": "Nothing on this day.", "backToMonth": "Back to month", "nothingThisWeek": "Nothing this week.", "play": "I play", "me": "Me", "paid": "Paid", "notPaid": "Not paid", "payAtCourt": "Pay at court", "invited": "Invited", "requested": "Waiting for {coach}’s OK", "waitlisted": "Waitlist", "offered": "Spot offered until {time}", "held": "Held until {time}", "cancelled": "Cancelled", "attended": "Attended", "noShow": "No-show", "campDay": "{title} day {n}", "kidWho": "{kid} · {coach}", "clash": "Clashes with {what} at {time}", "yourThing": "your {noun}", "kidThing": "{kid}’s {noun}", "nothingYet": "Nothing booked yet.", "findCoach": "Find a coach", "newCoach": "Add your first lesson time.", "addFirst": "Add your first lesson time", "rangeTooBig": "Ask for at most 366 days at a time.", "showLater": "Show later", "accept": "Accept", "decline": "Decline", "zone": "{zone}"}

CALENDAR_NOUNS = {"lesson": "lesson", "group": "group lesson", "hitting": "paid hitting session", "camp": "camp", "tournament": "tournament"}

CLIENT_KINDS = ("screen", "tap", "submit", "search", "error", "crash")

AGE_RANGE_MIN = 5

AGE_RANGE_MAX = 18

PAY_METHODS = ["card", "venmo", "zelle", "cash"]

TIMEZONE_GENERIC_NAMES = {
  "AST": "Alaska Time",
  "Africa/Abidjan": "Greenwich Mean Time",
  "Africa/Accra": "Greenwich Mean Time",
  "Africa/Addis_Ababa": "East Africa Time",
  "Africa/Algiers": "Central European Standard Time",
  "Africa/Asmara": "East Africa Time",
  "Africa/Asmera": "East Africa Time",
  "Africa/Bamako": "Greenwich Mean Time",
  "Africa/Bangui": "West Africa Time",
  "Africa/Banjul": "Greenwich Mean Time",
  "Africa/Bissau": "Greenwich Mean Time",
  "Africa/Blantyre": "Central Africa Time",
  "Africa/Brazzaville": "West Africa Time",
  "Africa/Bujumbura": "Central Africa Time",
  "Africa/Cairo": "Eastern European Time",
  "Africa/Casablanca": "Western European Time",
  "Africa/Ceuta": "Central European Time",
  "Africa/Conakry": "Greenwich Mean Time",
  "Africa/Dakar": "Greenwich Mean Time",
  "Africa/Dar_es_Salaam": "East Africa Time",
  "Africa/Djibouti": "East Africa Time",
  "Africa/Douala": "West Africa Time",
  "Africa/El_Aaiun": "Western European Time",
  "Africa/Freetown": "Greenwich Mean Time",
  "Africa/Gaborone": "Central Africa Time",
  "Africa/Harare": "Central Africa Time",
  "Africa/Johannesburg": "South Africa Standard Time",
  "Africa/Juba": "Central Africa Time",
  "Africa/Kampala": "East Africa Time",
  "Africa/Khartoum": "Central Africa Time",
  "Africa/Kigali": "Central Africa Time",
  "Africa/Kinshasa": "West Africa Time",
  "Africa/Lagos": "West Africa Time",
  "Africa/Libreville": "West Africa Time",
  "Africa/Lome": "Greenwich Mean Time",
  "Africa/Luanda": "West Africa Time",
  "Africa/Lubumbashi": "Central Africa Time",
  "Africa/Lusaka": "Central Africa Time",
  "Africa/Malabo": "West Africa Time",
  "Africa/Maputo": "Central Africa Time",
  "Africa/Maseru": "South Africa Standard Time",
  "Africa/Mbabane": "South Africa Standard Time",
  "Africa/Mogadishu": "East Africa Time",
  "Africa/Monrovia": "Greenwich Mean Time",
  "Africa/Nairobi": "East Africa Time",
  "Africa/Ndjamena": "West Africa Time",
  "Africa/Niamey": "West Africa Time",
  "Africa/Nouakchott": "Greenwich Mean Time",
  "Africa/Ouagadougou": "Greenwich Mean Time",
  "Africa/Porto-Novo": "West Africa Time",
  "Africa/Sao_Tome": "Greenwich Mean Time",
  "Africa/Timbuktu": "Greenwich Mean Time",
  "Africa/Tripoli": "Eastern European Standard Time",
  "Africa/Tunis": "Central European Standard Time",
  "Africa/Windhoek": "Central Africa Time",
  "America/Adak": "Hawaii-Aleutian Time",
  "America/Anchorage": "Alaska Time",
  "America/Anguilla": "Atlantic Standard Time",
  "America/Antigua": "Atlantic Standard Time",
  "America/Araguaina": "Brasilia Standard Time",
  "America/Argentina/Buenos_Aires": "Argentina Standard Time",
  "America/Argentina/Catamarca": "Argentina Standard Time",
  "America/Argentina/ComodRivadavia": "Argentina Standard Time",
  "America/Argentina/Cordoba": "Argentina Standard Time",
  "America/Argentina/Jujuy": "Argentina Standard Time",
  "America/Argentina/La_Rioja": "Argentina Standard Time",
  "America/Argentina/Mendoza": "Argentina Standard Time",
  "America/Argentina/Rio_Gallegos": "Argentina Standard Time",
  "America/Argentina/Salta": "Argentina Standard Time",
  "America/Argentina/San_Juan": "Argentina Standard Time",
  "America/Argentina/San_Luis": "Argentina Standard Time",
  "America/Argentina/Tucuman": "Argentina Standard Time",
  "America/Argentina/Ushuaia": "Argentina Standard Time",
  "America/Aruba": "Atlantic Standard Time",
  "America/Asuncion": "Paraguay Standard Time",
  "America/Atikokan": "Eastern Standard Time",
  "America/Atka": "Hawaii-Aleutian Time",
  "America/Bahia": "Brasilia Standard Time",
  "America/Bahia_Banderas": "Central Standard Time",
  "America/Barbados": "Atlantic Standard Time",
  "America/Belem": "Brasilia Standard Time",
  "America/Belize": "Central Standard Time",
  "America/Blanc-Sablon": "Atlantic Standard Time",
  "America/Boa_Vista": "Amazon Standard Time",
  "America/Bogota": "Colombia Standard Time",
  "America/Boise": "Mountain Time",
  "America/Buenos_Aires": "Argentina Standard Time",
  "America/Cambridge_Bay": "Mountain Time",
  "America/Campo_Grande": "Amazon Standard Time",
  "America/Cancun": "Eastern Standard Time",
  "America/Caracas": "Venezuela Time",
  "America/Catamarca": "Argentina Standard Time",
  "America/Cayenne": "French Guiana Time",
  "America/Cayman": "Eastern Standard Time",
  "America/Chicago": "Central Time",
  "America/Chihuahua": "Central Standard Time",
  "America/Ciudad_Juarez": "Mountain Time",
  "America/Coral_Harbour": "Eastern Standard Time",
  "America/Cordoba": "Argentina Standard Time",
  "America/Costa_Rica": "Central Standard Time",
  "America/Coyhaique": "Coyhaique Time",
  "America/Creston": "Mountain Standard Time",
  "America/Cuiaba": "Amazon Standard Time",
  "America/Curacao": "Atlantic Standard Time",
  "America/Danmarkshavn": "Greenwich Mean Time",
  "America/Dawson": "Yukon Time",
  "America/Dawson_Creek": "Mountain Standard Time",
  "America/Denver": "Mountain Time",
  "America/Detroit": "Eastern Time",
  "America/Dominica": "Atlantic Standard Time",
  "America/Edmonton": "Mountain Time (CA)",
  "America/Eirunepe": "Acre Standard Time",
  "America/El_Salvador": "Central Standard Time",
  "America/Ensenada": "Pacific Time",
  "America/Fort_Nelson": "Mountain Standard Time",
  "America/Fort_Wayne": "Eastern Time",
  "America/Fortaleza": "Brasilia Standard Time",
  "America/Glace_Bay": "Atlantic Time",
  "America/Godthab": "Greenland Time",
  "America/Goose_Bay": "Atlantic Time",
  "America/Grand_Turk": "Eastern Time",
  "America/Grenada": "Atlantic Standard Time",
  "America/Guadeloupe": "Atlantic Standard Time",
  "America/Guatemala": "Central Standard Time",
  "America/Guayaquil": "Ecuador Time",
  "America/Guyana": "Guyana Time",
  "America/Halifax": "Atlantic Time",
  "America/Havana": "Cuba Time",
  "America/Hermosillo": "Mexican Pacific Standard Time",
  "America/Indiana/Indianapolis": "Eastern Time",
  "America/Indiana/Knox": "Central Time",
  "America/Indiana/Marengo": "Eastern Time",
  "America/Indiana/Petersburg": "Eastern Time",
  "America/Indiana/Tell_City": "Central Time",
  "America/Indiana/Vevay": "Eastern Time",
  "America/Indiana/Vincennes": "Eastern Time",
  "America/Indiana/Winamac": "Eastern Time",
  "America/Indianapolis": "Eastern Time",
  "America/Inuvik": "Mountain Time (Inuvik)",
  "America/Iqaluit": "Eastern Time",
  "America/Jamaica": "Eastern Standard Time",
  "America/Jujuy": "Argentina Standard Time",
  "America/Juneau": "Alaska Time",
  "America/Kentucky/Louisville": "Eastern Time",
  "America/Kentucky/Monticello": "Eastern Time",
  "America/Knox_IN": "Central Time",
  "America/Kralendijk": "Atlantic Standard Time",
  "America/La_Paz": "Bolivia Time",
  "America/Lima": "Peru Standard Time",
  "America/Los_Angeles": "Pacific Time",
  "America/Louisville": "Eastern Time",
  "America/Lower_Princes": "Atlantic Standard Time",
  "America/Maceio": "Brasilia Standard Time",
  "America/Managua": "Central Standard Time",
  "America/Manaus": "Amazon Standard Time",
  "America/Marigot": "Atlantic Standard Time",
  "America/Martinique": "Atlantic Standard Time",
  "America/Matamoros": "Central Time",
  "America/Mazatlan": "Mexican Pacific Standard Time",
  "America/Mendoza": "Argentina Standard Time",
  "America/Menominee": "Central Time",
  "America/Merida": "Central Standard Time",
  "America/Metlakatla": "Alaska Time",
  "America/Mexico_City": "Central Standard Time",
  "America/Miquelon": "St. Pierre & Miquelon Time",
  "America/Moncton": "Atlantic Time",
  "America/Monterrey": "Central Standard Time",
  "America/Montevideo": "Uruguay Standard Time",
  "America/Montreal": "Eastern Time",
  "America/Montserrat": "Atlantic Standard Time",
  "America/Nassau": "Eastern Time",
  "America/New_York": "Eastern Time",
  "America/Nipigon": "Eastern Time",
  "America/Nome": "Alaska Time",
  "America/Noronha": "Fernando de Noronha Standard Time",
  "America/North_Dakota/Beulah": "Central Time",
  "America/North_Dakota/Center": "Central Time",
  "America/North_Dakota/New_Salem": "Central Time",
  "America/Nuuk": "Greenland Time",
  "America/Ojinaga": "Central Time",
  "America/Panama": "Eastern Standard Time",
  "America/Pangnirtung": "Eastern Time",
  "America/Paramaribo": "Suriname Time",
  "America/Phoenix": "Mountain Standard Time",
  "America/Port-au-Prince": "Eastern Time",
  "America/Port_of_Spain": "Atlantic Standard Time",
  "America/Porto_Acre": "Acre Standard Time",
  "America/Porto_Velho": "Amazon Standard Time",
  "America/Puerto_Rico": "Atlantic Standard Time",
  "America/Punta_Arenas": "Punta Arenas Time",
  "America/Rainy_River": "Central Time (CA)",
  "America/Rankin_Inlet": "Central Time",
  "America/Recife": "Brasilia Standard Time",
  "America/Regina": "Central Standard Time",
  "America/Resolute": "Central Time",
  "America/Rio_Branco": "Acre Standard Time",
  "America/Rosario": "Argentina Standard Time",
  "America/Santa_Isabel": "Pacific Time",
  "America/Santarem": "Brasilia Standard Time",
  "America/Santiago": "Chile Time",
  "America/Santo_Domingo": "Atlantic Standard Time",
  "America/Sao_Paulo": "Brasilia Standard Time",
  "America/Scoresbysund": "Greenland Time",
  "America/Shiprock": "Mountain Time",
  "America/Sitka": "Alaska Time",
  "America/St_Barthelemy": "Atlantic Standard Time",
  "America/St_Johns": "Newfoundland Time",
  "America/St_Kitts": "Atlantic Standard Time",
  "America/St_Lucia": "Atlantic Standard Time",
  "America/St_Thomas": "Atlantic Standard Time",
  "America/St_Vincent": "Atlantic Standard Time",
  "America/Swift_Current": "Central Standard Time",
  "America/Tegucigalpa": "Central Standard Time",
  "America/Thule": "Atlantic Time",
  "America/Thunder_Bay": "Eastern Time",
  "America/Tijuana": "Pacific Time",
  "America/Toronto": "Eastern Time",
  "America/Tortola": "Atlantic Standard Time",
  "America/Vancouver": "Pacific Time (CA)",
  "America/Virgin": "Atlantic Standard Time",
  "America/Whitehorse": "Yukon Time",
  "America/Winnipeg": "Central Time (CA)",
  "America/Yakutat": "Alaska Time",
  "America/Yellowknife": "Mountain Time (CA)",
  "Antarctica/Casey": "Australian Western Standard Time",
  "Antarctica/Davis": "Davis Time",
  "Antarctica/DumontDUrville": "Dumont d’Urville Time",
  "Antarctica/Macquarie": "Australian Eastern Time",
  "Antarctica/Mawson": "Mawson Time",
  "Antarctica/McMurdo": "New Zealand Time",
  "Antarctica/Palmer": "Palmer Land Time",
  "Antarctica/Rothera": "Rothera Time",
  "Antarctica/South_Pole": "New Zealand Time",
  "Antarctica/Syowa": "Syowa Time",
  "Antarctica/Troll": "Troll Station Time",
  "Antarctica/Vostok": "Vostok Time",
  "Arctic/Longyearbyen": "Central European Time",
  "Asia/Aden": "Arabian Standard Time",
  "Asia/Almaty": "Kazakhstan Time",
  "Asia/Amman": "JO Time",
  "Asia/Anadyr": "Kamchatka Standard Time",
  "Asia/Aqtau": "Kazakhstan Time",
  "Asia/Aqtobe": "Kazakhstan Time",
  "Asia/Ashgabat": "Turkmenistan Standard Time",
  "Asia/Ashkhabad": "Turkmenistan Standard Time",
  "Asia/Atyrau": "Kazakhstan Time",
  "Asia/Baghdad": "Arabian Standard Time",
  "Asia/Bahrain": "Arabian Standard Time",
  "Asia/Baku": "Azerbaijan Standard Time",
  "Asia/Bangkok": "Indochina Time",
  "Asia/Barnaul": "Krasnoyarsk Standard Time",
  "Asia/Beirut": "Eastern European Time",
  "Asia/Bishkek": "Kyrgyzstan Time",
  "Asia/Brunei": "Brunei Time",
  "Asia/Calcutta": "India Standard Time",
  "Asia/Chita": "Yakutsk Standard Time",
  "Asia/Choibalsan": "Ulaanbaatar Standard Time",
  "Asia/Chongqing": "China Standard Time",
  "Asia/Chungking": "China Standard Time",
  "Asia/Colombo": "India Standard Time",
  "Asia/Dacca": "Bangladesh Standard Time",
  "Asia/Damascus": "SY Time",
  "Asia/Dhaka": "Bangladesh Standard Time",
  "Asia/Dili": "Timor-Leste Time",
  "Asia/Dubai": "Gulf Standard Time",
  "Asia/Dushanbe": "Tajikistan Time",
  "Asia/Famagusta": "Eastern European Time",
  "Asia/Gaza": "Eastern European Time",
  "Asia/Harbin": "China Standard Time",
  "Asia/Hebron": "Eastern European Time",
  "Asia/Ho_Chi_Minh": "Indochina Time",
  "Asia/Hong_Kong": "Hong Kong Standard Time",
  "Asia/Hovd": "Khovd Standard Time",
  "Asia/Irkutsk": "Irkutsk Standard Time",
  "Asia/Istanbul": "Türkiye Standard Time",
  "Asia/Jakarta": "Western Indonesia Time",
  "Asia/Jayapura": "Eastern Indonesia Time",
  "Asia/Jerusalem": "Israel Time",
  "Asia/Kabul": "Afghanistan Time",
  "Asia/Kamchatka": "Kamchatka Standard Time",
  "Asia/Karachi": "Pakistan Standard Time",
  "Asia/Kashgar": "Ürümqi Time",
  "Asia/Kathmandu": "Nepal Time",
  "Asia/Katmandu": "Nepal Time",
  "Asia/Khandyga": "Yakutsk Standard Time",
  "Asia/Kolkata": "India Standard Time",
  "Asia/Krasnoyarsk": "Krasnoyarsk Standard Time",
  "Asia/Kuala_Lumpur": "Malaysia Time",
  "Asia/Kuching": "Malaysia Time",
  "Asia/Kuwait": "Arabian Standard Time",
  "Asia/Macao": "China Standard Time",
  "Asia/Macau": "China Standard Time",
  "Asia/Magadan": "Magadan Standard Time",
  "Asia/Makassar": "Central Indonesia Time",
  "Asia/Manila": "Philippine Standard Time",
  "Asia/Muscat": "Gulf Standard Time",
  "Asia/Nicosia": "Eastern European Time",
  "Asia/Novokuznetsk": "Krasnoyarsk Standard Time",
  "Asia/Novosibirsk": "Krasnoyarsk Standard Time",
  "Asia/Omsk": "Omsk Standard Time",
  "Asia/Oral": "Kazakhstan Time",
  "Asia/Phnom_Penh": "Indochina Time",
  "Asia/Pontianak": "Western Indonesia Time",
  "Asia/Pyongyang": "Korean Standard Time",
  "Asia/Qatar": "Arabian Standard Time",
  "Asia/Qostanay": "Kazakhstan Time",
  "Asia/Qyzylorda": "Kazakhstan Time",
  "Asia/Rangoon": "Myanmar Time",
  "Asia/Riyadh": "Arabian Standard Time",
  "Asia/Saigon": "Indochina Time",
  "Asia/Sakhalin": "Magadan Standard Time",
  "Asia/Samarkand": "Uzbekistan Standard Time",
  "Asia/Seoul": "Korean Standard Time",
  "Asia/Shanghai": "China Standard Time",
  "Asia/Singapore": "Singapore Standard Time",
  "Asia/Srednekolymsk": "Magadan Standard Time",
  "Asia/Taipei": "Taiwan Standard Time",
  "Asia/Tashkent": "Uzbekistan Standard Time",
  "Asia/Tbilisi": "Georgia Standard Time",
  "Asia/Tehran": "Iran Standard Time",
  "Asia/Tel_Aviv": "Israel Time",
  "Asia/Thimbu": "Bhutan Time",
  "Asia/Thimphu": "Bhutan Time",
  "Asia/Tokyo": "Japan Standard Time",
  "Asia/Tomsk": "Krasnoyarsk Standard Time",
  "Asia/Ujung_Pandang": "Central Indonesia Time",
  "Asia/Ulaanbaatar": "Ulaanbaatar Standard Time",
  "Asia/Ulan_Bator": "Ulaanbaatar Standard Time",
  "Asia/Urumqi": "Ürümqi Time",
  "Asia/Ust-Nera": "Vladivostok Standard Time",
  "Asia/Vientiane": "Indochina Time",
  "Asia/Vladivostok": "Vladivostok Standard Time",
  "Asia/Yakutsk": "Yakutsk Standard Time",
  "Asia/Yangon": "Myanmar Time",
  "Asia/Yekaterinburg": "Yekaterinburg Standard Time",
  "Asia/Yerevan": "Armenia Standard Time",
  "Atlantic/Azores": "Azores Time",
  "Atlantic/Bermuda": "Atlantic Time",
  "Atlantic/Canary": "Western European Time",
  "Atlantic/Cape_Verde": "Cape Verde Standard Time",
  "Atlantic/Faeroe": "Western European Time",
  "Atlantic/Faroe": "Western European Time",
  "Atlantic/Jan_Mayen": "Central European Time",
  "Atlantic/Madeira": "Western European Time",
  "Atlantic/Reykjavik": "Greenwich Mean Time",
  "Atlantic/South_Georgia": "South Georgia Time",
  "Atlantic/St_Helena": "Greenwich Mean Time",
  "Atlantic/Stanley": "Falkland Islands Standard Time",
  "Australia/ACT": "Australian Eastern Time",
  "Australia/Adelaide": "Australian Central Time",
  "Australia/Brisbane": "Australian Eastern Standard Time",
  "Australia/Broken_Hill": "Australian Central Time",
  "Australia/Canberra": "Australian Eastern Time",
  "Australia/Currie": "Australian Eastern Time",
  "Australia/Darwin": "Australian Central Standard Time",
  "Australia/Eucla": "Australian Central Western Standard Time",
  "Australia/Hobart": "Australian Eastern Time",
  "Australia/LHI": "Lord Howe Time",
  "Australia/Lindeman": "Australian Eastern Standard Time",
  "Australia/Lord_Howe": "Lord Howe Time",
  "Australia/Melbourne": "Australian Eastern Time",
  "Australia/NSW": "Australian Eastern Time",
  "Australia/North": "Australian Central Standard Time",
  "Australia/Perth": "Australian Western Standard Time",
  "Australia/Queensland": "Australian Eastern Standard Time",
  "Australia/South": "Australian Central Time",
  "Australia/Sydney": "Australian Eastern Time",
  "Australia/Tasmania": "Australian Eastern Time",
  "Australia/Victoria": "Australian Eastern Time",
  "Australia/West": "Australian Western Standard Time",
  "Australia/Yancowinna": "Australian Central Time",
  "BST": "Bangladesh Standard Time",
  "Brazil/Acre": "Acre Standard Time",
  "Brazil/DeNoronha": "Fernando de Noronha Standard Time",
  "Brazil/East": "Brasilia Standard Time",
  "Brazil/West": "Amazon Standard Time",
  "CET": "Central European Time",
  "CST": "Central Time",
  "CST6CDT": "GMT-06:00",
  "Canada/Atlantic": "Atlantic Time",
  "Canada/Central": "Central Time (CA)",
  "Canada/Eastern": "Eastern Time",
  "Canada/Mountain": "Mountain Time (CA)",
  "Canada/Newfoundland": "Newfoundland Time",
  "Canada/Pacific": "Pacific Time (CA)",
  "Canada/Saskatchewan": "Central Standard Time",
  "Canada/Yukon": "Yukon Time",
  "Chile/Continental": "Chile Time",
  "Chile/EasterIsland": "Easter Island Time",
  "Cuba": "Cuba Time",
  "EET": "Eastern European Time",
  "EST": "Eastern Standard Time",
  "EST5EDT": "GMT-05:00",
  "Egypt": "Eastern European Time",
  "Eire": "IE Time",
  "Etc/GMT": "GMT+00:00",
  "Etc/GMT+0": "Greenwich Mean Time",
  "Etc/GMT+1": "GMT-01:00",
  "Etc/GMT+10": "GMT-10:00",
  "Etc/GMT+11": "GMT-11:00",
  "Etc/GMT+12": "GMT-12:00",
  "Etc/GMT+2": "GMT-02:00",
  "Etc/GMT+3": "GMT-03:00",
  "Etc/GMT+4": "GMT-04:00",
  "Etc/GMT+5": "GMT-05:00",
  "Etc/GMT+6": "GMT-06:00",
  "Etc/GMT+7": "GMT-07:00",
  "Etc/GMT+8": "GMT-08:00",
  "Etc/GMT+9": "GMT-09:00",
  "Etc/GMT-0": "Greenwich Mean Time",
  "Etc/GMT-1": "GMT+01:00",
  "Etc/GMT-10": "GMT+10:00",
  "Etc/GMT-11": "GMT+11:00",
  "Etc/GMT-12": "GMT+12:00",
  "Etc/GMT-13": "GMT+13:00",
  "Etc/GMT-14": "GMT+14:00",
  "Etc/GMT-2": "GMT+02:00",
  "Etc/GMT-3": "GMT+03:00",
  "Etc/GMT-4": "GMT+04:00",
  "Etc/GMT-5": "GMT+05:00",
  "Etc/GMT-6": "GMT+06:00",
  "Etc/GMT-7": "GMT+07:00",
  "Etc/GMT-8": "GMT+08:00",
  "Etc/GMT-9": "GMT+09:00",
  "Etc/GMT0": "Greenwich Mean Time",
  "Etc/Greenwich": "Greenwich Mean Time",
  "Etc/UCT": "GMT+00:00",
  "Etc/UTC": "GMT+00:00",
  "Etc/Universal": "GMT+00:00",
  "Etc/Zulu": "GMT+00:00",
  "Europe/Amsterdam": "Central European Time",
  "Europe/Andorra": "Central European Time",
  "Europe/Astrakhan": "Samara Standard Time",
  "Europe/Athens": "Eastern European Time",
  "Europe/Belfast": "GB Time",
  "Europe/Belgrade": "Central European Time",
  "Europe/Berlin": "Central European Time",
  "Europe/Bratislava": "Central European Time",
  "Europe/Brussels": "Central European Time",
  "Europe/Bucharest": "Eastern European Time",
  "Europe/Budapest": "Central European Time",
  "Europe/Busingen": "Central European Time",
  "Europe/Chisinau": "Eastern European Time",
  "Europe/Copenhagen": "Central European Time",
  "Europe/Dublin": "IE Time",
  "Europe/Gibraltar": "Central European Time",
  "Europe/Guernsey": "GG Time",
  "Europe/Helsinki": "Eastern European Time",
  "Europe/Isle_of_Man": "IM Time",
  "Europe/Istanbul": "Türkiye Standard Time",
  "Europe/Jersey": "JE Time",
  "Europe/Kaliningrad": "Eastern European Standard Time",
  "Europe/Kiev": "Eastern European Time",
  "Europe/Kirov": "Moscow Standard Time",
  "Europe/Kyiv": "Eastern European Time",
  "Europe/Lisbon": "Western European Time",
  "Europe/Ljubljana": "Central European Time",
  "Europe/London": "GB Time",
  "Europe/Luxembourg": "Central European Time",
  "Europe/Madrid": "Central European Time",
  "Europe/Malta": "Central European Time",
  "Europe/Mariehamn": "Eastern European Time",
  "Europe/Minsk": "Moscow Standard Time",
  "Europe/Monaco": "Central European Time",
  "Europe/Moscow": "Moscow Standard Time",
  "Europe/Nicosia": "Eastern European Time",
  "Europe/Oslo": "Central European Time",
  "Europe/Paris": "Central European Time",
  "Europe/Podgorica": "Central European Time",
  "Europe/Prague": "Central European Time",
  "Europe/Riga": "Eastern European Time",
  "Europe/Rome": "Central European Time",
  "Europe/Samara": "Samara Standard Time",
  "Europe/San_Marino": "Central European Time",
  "Europe/Sarajevo": "Central European Time",
  "Europe/Saratov": "Samara Standard Time",
  "Europe/Simferopol": "Moscow Standard Time",
  "Europe/Skopje": "Central European Time",
  "Europe/Sofia": "Eastern European Time",
  "Europe/Stockholm": "Central European Time",
  "Europe/Tallinn": "Eastern European Time",
  "Europe/Tirane": "Central European Time",
  "Europe/Tiraspol": "Eastern European Time",
  "Europe/Ulyanovsk": "Samara Standard Time",
  "Europe/Uzhgorod": "Eastern European Time",
  "Europe/Vaduz": "Central European Time",
  "Europe/Vatican": "Central European Time",
  "Europe/Vienna": "Central European Time",
  "Europe/Vilnius": "Eastern European Time",
  "Europe/Volgograd": "Moscow Standard Time",
  "Europe/Warsaw": "Central European Time",
  "Europe/Zagreb": "Central European Time",
  "Europe/Zaporozhye": "Eastern European Time",
  "Europe/Zurich": "Central European Time",
  "GB": "GB Time",
  "GB-Eire": "GB Time",
  "GMT": "GMT+00:00",
  "GMT+0": "GMT+00:00",
  "GMT-0": "GMT+00:00",
  "GMT0": "GMT+00:00",
  "Greenwich": "Greenwich Mean Time",
  "HST": "Hawaii-Aleutian Standard Time",
  "Hongkong": "Hong Kong Standard Time",
  "IST": "India Standard Time",
  "Iceland": "Greenwich Mean Time",
  "Indian/Antananarivo": "East Africa Time",
  "Indian/Chagos": "Indian Ocean Time",
  "Indian/Christmas": "Christmas Island Time",
  "Indian/Cocos": "Cocos Islands Time",
  "Indian/Comoro": "East Africa Time",
  "Indian/Kerguelen": "French Southern & Antarctic Time",
  "Indian/Mahe": "Seychelles Time",
  "Indian/Maldives": "Maldives Time",
  "Indian/Mauritius": "Mauritius Standard Time",
  "Indian/Mayotte": "East Africa Time",
  "Indian/Reunion": "Réunion Time",
  "Iran": "Iran Standard Time",
  "Israel": "Israel Time",
  "JST": "Japan Standard Time",
  "Jamaica": "Eastern Standard Time",
  "Japan": "Japan Standard Time",
  "Kwajalein": "Marshall Islands Time",
  "Libya": "Eastern European Standard Time",
  "MET": "Central European Time",
  "MST": "Mountain Standard Time",
  "MST7MDT": "GMT-07:00",
  "Mexico/BajaNorte": "Pacific Time",
  "Mexico/BajaSur": "Mexican Pacific Standard Time",
  "Mexico/General": "Central Standard Time",
  "NST": "New Zealand Time",
  "NZ": "New Zealand Time",
  "NZ-CHAT": "Chatham Time",
  "Navajo": "Mountain Time",
  "PRC": "China Standard Time",
  "PST": "Pacific Time",
  "PST8PDT": "GMT-08:00",
  "Pacific/Apia": "Samoa Standard Time",
  "Pacific/Auckland": "New Zealand Time",
  "Pacific/Bougainville": "Bougainville Time",
  "Pacific/Chatham": "Chatham Time",
  "Pacific/Chuuk": "Chuuk Time",
  "Pacific/Easter": "Easter Island Time",
  "Pacific/Efate": "Vanuatu Standard Time",
  "Pacific/Enderbury": "Phoenix Islands Time",
  "Pacific/Fakaofo": "Tokelau Time",
  "Pacific/Fiji": "Fiji Standard Time",
  "Pacific/Funafuti": "Tuvalu Time",
  "Pacific/Galapagos": "Galapagos Time",
  "Pacific/Gambier": "Gambier Time",
  "Pacific/Guadalcanal": "Solomon Islands Time",
  "Pacific/Guam": "Chamorro Standard Time",
  "Pacific/Honolulu": "Hawaii-Aleutian Standard Time",
  "Pacific/Johnston": "Hawaii-Aleutian Standard Time",
  "Pacific/Kanton": "Phoenix Islands Time",
  "Pacific/Kiritimati": "Line Islands Time",
  "Pacific/Kosrae": "Kosrae Time",
  "Pacific/Kwajalein": "Marshall Islands Time",
  "Pacific/Majuro": "Marshall Islands Time",
  "Pacific/Marquesas": "Marquesas Time",
  "Pacific/Midway": "American Samoa Standard Time",
  "Pacific/Nauru": "Nauru Time",
  "Pacific/Niue": "Niue Time",
  "Pacific/Norfolk": "Norfolk Island Time",
  "Pacific/Noumea": "New Caledonia Standard Time",
  "Pacific/Pago_Pago": "American Samoa Standard Time",
  "Pacific/Palau": "Palau Time",
  "Pacific/Pitcairn": "Pitcairn Time",
  "Pacific/Pohnpei": "Pohnpei Time",
  "Pacific/Ponape": "Pohnpei Time",
  "Pacific/Port_Moresby": "Papua New Guinea Time",
  "Pacific/Rarotonga": "Cook Islands Standard Time",
  "Pacific/Saipan": "Chamorro Standard Time",
  "Pacific/Samoa": "American Samoa Standard Time",
  "Pacific/Tahiti": "Tahiti Time",
  "Pacific/Tarawa": "Gilbert Islands Time",
  "Pacific/Tongatapu": "Tonga Standard Time",
  "Pacific/Truk": "Chuuk Time",
  "Pacific/Wake": "Wake Island Time",
  "Pacific/Wallis": "Wallis & Futuna Time",
  "Pacific/Yap": "Chuuk Time",
  "Poland": "Central European Time",
  "Portugal": "Western European Time",
  "ROC": "Taiwan Standard Time",
  "ROK": "Korean Standard Time",
  "SST": "Solomon Islands Time",
  "Singapore": "Singapore Standard Time",
  "Turkey": "Türkiye Standard Time",
  "UCT": "GMT+00:00",
  "US/Alaska": "Alaska Time",
  "US/Aleutian": "Hawaii-Aleutian Time",
  "US/Arizona": "Mountain Standard Time",
  "US/Central": "Central Time",
  "US/East-Indiana": "Eastern Time",
  "US/Eastern": "Eastern Time",
  "US/Hawaii": "Hawaii-Aleutian Standard Time",
  "US/Indiana-Starke": "Central Time",
  "US/Michigan": "Eastern Time",
  "US/Mountain": "Mountain Time",
  "US/Pacific": "Pacific Time",
  "US/Pacific-New": "Pacific Time",
  "US/Samoa": "American Samoa Standard Time",
  "UTC": "GMT+00:00",
  "Universal": "GMT+00:00",
  "W-SU": "Moscow Standard Time",
  "WET": "Western European Time",
  "Zulu": "GMT+00:00",
}
