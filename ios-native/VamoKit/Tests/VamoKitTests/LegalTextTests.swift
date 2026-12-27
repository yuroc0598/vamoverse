import Foundation
import Testing
@testable import VamoKit

struct LegalTextTests {
    @Test func termsMatchTheAgreedText() {
        #expect(LegalText.normalized(LegalText.terms) == """
Terms
Effective November 1, 2026
In short
Coaches and paid hitters run their own business and offer sessions here. Players and parents book and pay them. We make the app. Every booking shows its price and its cancellation rule before you pay, and that is the rule that counts.
1. Who we are
Vamoverse is run by B8A (“we”). We make the app that coaches, paid hitters, players and parents in the United States use to plan tennis. We are not a club, we don’t employ coaches, and we don’t give lessons. By using Vamoverse, you agree to these terms.
2. Your account
You need to be 18 or older. You sign in with your mobile number and a password, or with a code we text you. Please give your real name and keep your sign-in to yourself. Tell us right away if someone else is using your account.
3. Children
Children don’t have their own account. A parent or guardian adds a child and confirms they can manage the child’s tennis. Bookings, payments and messages about a child go to the parent. Coaches write to the parent, never to the child. If you add a child, you agree to these terms for that child too.
4. Coaches and paid hitters
Coaches and paid hitters work for themselves. They set the time, place, price and level, and they are responsible for the session, for a safe court and for their own taxes, insurance and licences. What a coach says about experience, certificates or background checks must be true. We don’t check it, so please ask the coach.
If you coach here, use what you see about a family only for their tennis.
If we charge coaches a fee or a subscription, the app shows it before they agree to it.
5. Bookings, waitlists and invites
A booking is between you and the coach. The app shows the time, place, price and cancellation rule before you book, and your booking keeps them.
• A class can ask for a certain level. If yours is different, the coach answers first, and nothing is charged until you’re in. You see the price and the cancellation rule before you ask. If the class changes before the coach answers, you look at it and ask again.
• If a coach has no open times, you can request a lesson. The coach picks the time and sends you an invite. Nothing is booked or charged until you accept it.
• A waitlist is free and is not a booking. Open spots are offered in order. The coach can also let someone in directly.
• An invite or an offered spot shows until when it is held. After that it expires, and nothing is booked or charged.
6. Prices and card payments
The coach sets the price. If you pay by card, a card fee is added. You see the total, and when your card is charged, before you pay. Stripe handles the payment and your card number. We never see the full number.
7. Cancelling and money back
Each coach chooses how long cancelling is free (until 12, 24 or 48 hours before the start) and what a late cancellation costs: nothing, half the price or the full price.
• If you cancel in time, you get back everything you paid, with the card fee.
• If you cancel late, you pay the late fee. If you paid by card, the card fee isn’t given back.
• If a late cancellation costs nothing, cancelling stays free until the start. You get back everything you paid, with the card fee.
• If your card wasn’t charged yet, that charge is dropped. After a late cancellation you only owe the late fee.
8. When the coach moves or cancels
A private lesson moves only if you both agree. The request says what happens if you say no: the lesson stays as it is, or it is cancelled at no charge. A coach can move a class or a camp day, for example because of the weather or the court. You’re told the old time, the new time and the reason. If you didn’t agree to the new time or place, you can cancel at no charge until it starts.
If the coach cancels, or takes you off a class, you get everything back, with the card fee.
9. Camps and tournaments
Camps and tournaments have their own refund rule, shown before you sign up. Usually cancelling is free until 7 days before the first day. After that, half the price comes back, without the card fee. Nothing comes back once it has started. If the coach cancels a day, that day’s share comes back with its card fee. Some ask you to agree to a waiver, which the coach writes.
10. Venmo, Zelle and cash
You can pay some coaches directly. That money goes from you to the coach. We only note what each of you reports. We don’t hold it, move it or send it back. If money has to go back, the coach sends it to you.
11. Prepaid lessons
Some coaches sell packs of lessons. A pack works only with that coach, for one lesson at a time. Cancel in time and the lesson goes back to your pack. Cancel late and it is used up. If a late cancellation costs nothing, the lesson goes back to your pack until the start.
12. Playing safely
Tennis is a sport, and people can get hurt. By booking or playing, you accept that risk for yourself and for a child you manage. Follow the coach’s and the court’s safety rules, and check with a doctor first if you have a health concern.
13. Being good to each other
Be respectful on court and in chat. Don’t harass, threaten or mislead anyone, and don’t send ads to people here. Never use Vamoverse to write to a child directly. You can block or report someone. We may warn, pause or close an account that breaks these rules. If someone is in danger, call 911 first.
14. Texts, email and notifications
When you add your mobile number, you agree to texts about your account: sign-in codes, bookings, payments and reminders. How many you get depends on your bookings. Message and data rates may apply. To stop booking texts, turn them off in Settings. You can also reply STOP. That stops every text from us, also sign-in codes, so you then sign in with your password. Reply HELP for help. We don’t send marketing texts.
15. What you post
Your messages, photos and profile stay yours. You let us store them and show them to the people you share them with, so the app can work. Post only what you’re allowed to share, and ask a parent before you share a photo of a child. We may remove posts that break these terms.
16. Connected assistants
You can connect your own AI assistant and choose what it may do. What it does with your permission counts as done by you. You can disconnect it at any time. We’re not responsible for assistants made by others.
17. Leaving
You can delete your account in Settings once your upcoming bookings are cancelled and nothing is left to pay. The Privacy Policy says what is deleted and what is kept. If we close an account, bookings that were already made still follow their cancellation rule.
18. If something goes wrong
We work to keep Vamoverse running, but it can be down or have errors. We offer it as it is, without promises beyond these terms. Coaches are responsible for their sessions, and we’re not responsible for what happens there or for payments made outside the app.
If we do owe you something, it is at most what you paid us in the last 12 months or 100 dollars, whichever is more, and doesn’t include losses we couldn’t have expected. None of this takes away rights the law gives you.
19. Disagreements
Please talk to the coach first, then to us. Most things can be solved that way. These terms follow the law of California, and courts there decide if we can’t agree, unless the law where you live says otherwise.
20. The iPhone app
These terms are between you and us, not Apple. Apple has no duty to support or maintain the app and isn’t responsible for claims about it, including claims about safety, consumer law or intellectual property. You may use the app on Apple devices you own or control, under the App Store rules. You can’t pass this right on to someone else. Follow the terms of others that apply too, such as your phone plan. If the app doesn’t work as promised, you can tell Apple, and Apple refunds what you paid for the app, if anything. You confirm that you’re not in a country under a US embargo or on a US list of blocked people. Apple can enforce this section.
21. Changes
If we change something important, we tell you in the app before it starts. If you keep using Vamoverse after that, the new terms apply.
22. Contact
hello@vamoverse.app
B8A, 100 Main Street, Suite 200, Fremont, CA 94538
(415) 555-0100
""")
    }

    @Test func privacyMatchesTheAgreedText() {
        #expect(LegalText.normalized(LegalText.privacy) == """
Privacy
Effective November 1, 2026
In short
We use your information to run your bookings, payments and chats, and for nothing else. We don’t sell it, and we show no ads. Parents control everything about their children, and you can delete your account in Settings.
1. Who we are
Vamoverse is run by B8A (“we”). This policy covers our website and iPhone app. Questions? Write to privacy@vamoverse.app.
2. What you give us
• Your name, @username, mobile number and password, and an email address or photo if you add them.
• Your tennis details: level or rating, home courts, and gender if you add it for men’s, women’s or mixed events.
• If you coach: your hours, prices, courts, certificates and the notes you write about lessons.
• Your bookings, payments, messages, and the reasons you give when you change or cancel something.
• Your location, only when you share it in a chat. Your phone sends it once, for that message.
3. Children
A parent or guardian adds a child and confirms they can manage the child’s tennis. We keep that confirmation. About a child we keep the name, birth year, level, bookings, payments, coach’s notes and a photo if you add one. For a camp we also keep whether photos are allowed and the waiver you agreed to.
Children have no account, can’t be found in search, and never get messages from us or from a coach. We don’t use a child’s information for ads. In Settings, under Parental controls, you can see and correct a child’s details. You can remove a child who has no upcoming bookings. That takes the child out of your account and deletes the photos. Past bookings, payment records and your confirmation stay.
If you think someone added your child without permission, write to us and we’ll remove the child.
4. What we learn when you use the app
• Your device type, app version and sign-in times, to keep accounts safe.
• Your internet address (IP), to stop repeated sign-in attempts and misuse.
• Which screens are opened and which errors happen, so we can fix problems. We don’t record what you type for this.
5. What others tell us
A coach can invite you with your mobile number, add you to a class or write a note about your lesson. Someone who pays or books for you gives us your name. If something is wrong, tell us and we’ll correct it.
6. Who sees what
• Your coach sees your bookings, level, payments to that coach, and your messages. If you cancel, only the coach sees why.
• In a class chat, others see a nickname until you choose to show your name and photo.
• When a coach moves or cancels a class, everyone in it sees the reason the coach gave.
• A coach’s page is public and shows what the coach adds to it. You choose who can find you in Privacy.
Coaches run their own business. What a coach writes down outside the app is up to that coach.
7. Companies that help us
Each one gets only what it needs.
• Stripe: card payments. Your card number goes to Stripe, not to us.
• Twilio: texts. It gets your mobile number and the message.
• Resend: email. It gets your email address and the message.
• Apple: push notifications on iPhone.
• Our hosting and database providers: they run the app and store its data.
• Anthropic: only if you use the assistant inside the iPhone app. It gets your question and the details needed to answer it.
We also share information if the law requires it, or with a new owner if Vamoverse is sold. In that case this policy still applies to it.
8. What we don’t do
We don’t sell your information. We don’t share it for ads, and we have no ad or tracking tools in the app. We never share your mobile number, or your agreement to get texts, with anyone for marketing.
9. Venmo, Zelle and cash
Those payments happen outside Vamoverse. We only keep what you and the coach report: the amount, the way it was paid, and whether it arrived.
10. Assistants and calendars you connect
An assistant you connect sees only what you allow. A calendar link shows your bookings in the calendar you choose, so don’t share the link. You can turn both off in Settings. What the other company does with it follows its own policy.
11. Texts, email and push
You choose in Settings what you get and how. Replying STOP to a text stops every text, also sign-in codes, so you then sign in with your password.
12. Cookies
Our website uses a few cookies of its own: to keep you signed in and to remember your time zone and calendar view. There are no advertising cookies.
13. How long we keep it
We keep your information while you have an account. When you delete it, we delete your profile, photos, children, phone, email, calendar links and connected assistants. Your name is replaced with “Deleted user” in old bookings and in messages you sent to others. Records of payments are kept for 7 years, because tax law needs them. Backups are gone after 30 days.
Before you can delete your account, cancel upcoming bookings and settle what is owed.
14. Keeping it safe
Connections are encrypted, passwords are stored so that nobody can read them, and only people who need it can reach the data. No system is perfect. If a breach affects you, we’ll tell you.
15. Your rights
You can see and correct most things in the app. You can also ask us for a copy, a correction or deletion, wherever you live. In California and some other states the law gives you these rights, and the right to say no to selling or sharing your information, which we don’t do. We never treat you worse for asking. Write to privacy@vamoverse.app from your account’s email, or give us your mobile number so we can check it’s you. We answer within 45 days.
16. Changes
If we change something important, we tell you in the app before it starts. The date at the top shows the latest version.
17. Contact
privacy@vamoverse.app
B8A, 100 Main Street, Suite 200, Fremont, CA 94538
(415) 555-0100
""")
    }

    @Test func privacyNamesNoCompanyOrPlaceForHosting() {
        let privacy = LegalText.normalized(LegalText.privacy)
        #expect(privacy.contains("Our hosting and database providers: they run the app and store its data."))
        #expect(!privacy.contains("Vercel") && !privacy.contains("in the United States"))
        #expect(LegalText.normalized(LegalText.terms).contains("Vamoverse is run by B8A"))
    }
}
