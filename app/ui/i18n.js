/* jdot app language: English or Persian (فارسی, right to left). Loaded before app.js.
   Static text (index.html and fixed strings in app.js) is swapped in place as it appears on screen; text with
   numbers or names goes through jdotT(). People's messages and summaries (elements with dir="auto") are never
   touched: the summary language is a separate setting. */
(() => {
  "use strict";
  let lang = "en";
  try { lang = localStorage.getItem("td_lang") === "fa" ? "fa" : "en"; } catch {}
  window.jdotLang = lang;
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "fa" ? "rtl" : "ltr";

  const FA = {
    // ── navigation and lists ──
    "Inbox": "صندوق", "Open": "باز", "Urgent": "فوری", "Direct": "مستقیم", "Direct to you": "مستقیم برای شما", "Open comments": "کامنت‌های باز",
    "People": "آدم‌ها", "Done": "انجام شد", "All": "همه", "All messages": "همه‌ی پیام‌ها", "You": "شما", "Ask jdot": "از jdot بپرس",
    "Reminders": "یادآورها", "Tempo & AI": "Tempo و هوش مصنوعی", "Tempo & AI settings": "تنظیمات Tempo و هوش مصنوعی",
    "Search messages, people…": "جستجوی پیام‌ها و آدم‌ها…", "Search messages": "جستجوی پیام‌ها", "Press / to search": "برای جستجو / را بزنید",
    "Live": "وصل", "Syncing…": "همگام‌سازی…", "Tempo offline": "Tempo در دسترس نیست", "Signed out": "خارج شده", "Connecting…": "در حال اتصال…",
    "Click to sync now.": "برای همگام‌سازی کلیک کنید.", "no connection": "اتصال نیست",
    "Light theme": "تم روشن", "Dark theme": "تم تیره", "Switch to the light theme": "رفتن به تم روشن", "Switch to the dark theme": "رفتن به تم تیره", "Theme": "تم",
    "Inbox zero": "همه‌چیز مرتب است",
    "Nothing needs you. A chat shows up here, already summarized, once it’s quiet and aimed at you (direct, a reply, a mention or your name).": "کاری منتظر شما نیست. هر گفتگویی که با شما کار دارد (مستقیم، ریپلای، منشن یا اسم شما) وقتی ساکت شد، خلاصه‌شده اینجا می‌آید.",
    "No urgent messages": "پیام فوری‌ای نیست", "When one arrives you’ll also get a desktop notification.": "وقتی برسد، نوتیفیکیشن هم می‌گیرید.",
    "Nothing direct right now": "فعلاً پیام مستقیمی نیست", "Private chats and things aimed at you show up here. Group messages stay in Open.": "چت‌های خصوصی اینجا می‌آیند. گروه‌ها در «باز» می‌مانند.",
    "Nothing closed yet": "هنوز چیزی بسته نشده", "Messages marked “Done” collect here.": "گفتگوهایی که «انجام شد» بخورند اینجا جمع می‌شوند.",
    "No open comments": "کامنت بازی نیست",
    "Figma comments waiting on you show up here, one card per comment thread. They leave this list when you mark them Done or they’re resolved in Figma.": "کامنت‌های فیگمایی که منتظر شما هستند، هر رشته یک کارت. وقتی «انجام شد» بزنید یا در فیگما ریزالو شوند از اینجا می‌روند.",
    "No chats yet": "هنوز گفتگویی نیست",
    "Every chat from Tempo shows up here once it’s summarized, one card per chat per day, including group talk that isn’t aimed at you.": "همه‌ی گفتگوها بعد از خلاصه شدن اینجا هستند، هر چت در هر روز یک کارت، حتی گفتگوهای گروهی که با شما کاری ندارند.",
    "No results": "نتیجه‌ای نیست", "No one matches": "کسی پیدا نشد", "No people yet": "هنوز کسی نیست", "Everyone who writes to you shows up here.": "هر کسی که به شما پیام بدهد اینجا می‌آید.",
    "{n} conversation": "{n} گفتگو", "{n} conversations": "{n} گفتگو", "{n} person": "{n} نفر", "{n} people": "{n} نفر",
    "Summarizing {n} chat…": "در حال خلاصه‌کردن {n} گفتگو…", "Summarizing {n} chats…": "در حال خلاصه‌کردن {n} گفتگو…",
    "New chats show up here once they’ve gone quiet and are summarized.": "گفتگوهای تازه وقتی ساکت شدند و خلاصه شدند اینجا می‌آیند.",
    "Nothing matches “{q}”.": "چیزی با «{q}» پیدا نشد.", "Nobody called “{q}”.": "کسی به اسم «{q}» نیست.",
    "Updating": "در حال به‌روزرسانی", "New messages; the summary updates when the chat goes quiet": "پیام تازه آمده؛ وقتی گفتگو ساکت شد خلاصه به‌روز می‌شود",
    "Muted": "بی‌صدا", "Unread": "خوانده‌نشده", "For you": "برای شما", "Not aimed at you": "با شما کاری ندارد", "Direct chat": "چت مستقیم", "Comment for you": "کامنت برای شما",
    "{name} mentioned you": "{name} از شما اسم برد", "{name} replied to you": "{name} به شما ریپلای کرد",
    "Normal": "معمولی", "Low": "کم‌اهمیت", "Summary soon": "خلاصه به‌زودی", "Not analyzed": "بررسی نشده",
    "Group": "گروه", "Group chat": "چت گروهی", "Message": "پیام", "Messages": "پیام‌ها",
    "Today": "امروز", "Yesterday": "دیروز", "Tomorrow": "فردا", "just now": "همین الان", "now": "الان", "in {n} min": "{n} دقیقه‌ی دیگر",
    // ── conversation ──
    "Back to list": "برگشت به لیست", "Back to people": "برگشت به آدم‌ها", "Pick a conversation": "یک گفتگو انتخاب کنید", "Pick a person": "یک نفر را انتخاب کنید", "No message selected": "پیامی انتخاب نشده", "Pick a message from the list. New messages appear automatically.": "یک پیام از لیست انتخاب کنید. پیام‌های تازه خودشان اینجا می‌آیند.",
    "Its summary and messages show up here.": "خلاصه‌اش اینجا نشان داده می‌شود.", "See everything they asked you for, and what’s still pending.": "همه‌ی چیزهایی که از شما خواسته و آنچه هنوز مانده.",
    "Couldn’t open this message": "این گفتگو باز نشد", "It may have been removed. Pick another one.": "شاید حذف شده باشد. یکی دیگر را انتخاب کنید.",
    "Open in Telegram": "باز کردن در تلگرام", "Open in Figma": "باز کردن در فیگما", "Open in Plane": "باز کردن در Plane", "Open original": "باز کردن اصل پیام",
    "Mute": "بی‌صدا", "Unmute": "صدادار", "Reopen": "باز کردن دوباره",
    "Notifications from this chat are off": "نوتیفیکیشن این گفتگو خاموش است", "Stop notifications from this chat": "خاموش کردن نوتیفیکیشن این گفتگو",
    "Muted. You won’t get notifications from this chat.": "بی‌صدا شد. دیگر از این گفتگو نوتیفیکیشن نمی‌گیرید.", "Unmuted.": "صدادار شد.",
    "Summary": "خلاصه", "Asked of you": "از شما خواسته‌اند", "Where it points": "به کجا اشاره دارد", "Where the comment points": "کامنت به کجا اشاره دارد",
    "Design around the comment": "طراحی اطراف کامنت", "Design around the comment: {t}": "طراحی اطراف کامنت: {t}",
    "New messages. The summary updates once the chat is quiet.": "پیام تازه آمده. وقتی گفتگو ساکت شد، خلاصه به‌روز می‌شود.",
    "{n} message": "{n} پیام", "{n} messages": "{n} پیام", "Messages ({n})": "پیام‌ها ({n})",
    "Claude couldn’t summarize this chat, so the messages are below.": "Claude نتوانست این گفتگو را خلاصه کند، برای همین پیام‌ها پایین هستند.",
    "Connect Claude and every chat is summarized here, so you don’t have to read the messages. ": "Claude را وصل کنید تا هر گفتگو اینجا خلاصه شود و لازم نباشد پیام‌ها را بخوانید. ",
    "Connect Claude": "وصل کردن Claude",
    "Conversation marked done and moved out of Open.": "گفتگو انجام شد و از «باز» بیرون رفت.", "Undo": "برگرداندن",
    "Couldn’t change the status. Try again.": "وضعیت تغییر نکرد. دوباره امتحان کنید.",
    "Private note": "یادداشت شخصی", "Add a private note…": "یادداشت شخصی بنویسید…", "Add note": "افزودن یادداشت", "Your notes": "یادداشت‌های شما",
    "Note added.": "یادداشت اضافه شد.", "The note is empty.": "یادداشت خالی است.", "Couldn’t save the note. Your text is kept — try again.": "یادداشت ذخیره نشد. متن شما مانده؛ دوباره امتحان کنید.",
    "Ctrl/⌘ + Enter": "Ctrl/⌘ + Enter",
    "Mark done: {t}": "انجام شد: {t}", "Mark not done: {t}": "انجام نشده: {t}",
    // ── people ──
    "{n} pending": "{n} مانده", "{n} done": "{n} انجام‌شده", "All clear": "چیزی نمانده", "Nothing pending": "چیزی نمانده",
    "{n} thing waiting on you": "{n} کار منتظر شماست", "{n} things waiting on you": "{n} کار منتظر شماست",
    "What {name} asked for": "آنچه {name} خواسته", "You’re good to go with {name}": "با {name} همه‌چیز انجام شده",
    "Nothing {name} asked for is pending.": "از خواسته‌های {name} چیزی نمانده.", "Nothing found — connect Claude so jdot can pick out what people ask you for.": "چیزی پیدا نشد. Claude را وصل کنید تا jdot خواسته‌ها را پیدا کند.",
    "Copy “you’re good to go” message": "کپی پیام «you’re good to go»", "Copied. Paste it in your chat with ": "کپی شد. در چت با این شخص بچسبانید: ",
    "Couldn’t copy. Try again.": "کپی نشد. دوباره امتحان کنید.", "Done in the last 2 weeks ({n})": "انجام‌شده در ۲ هفته‌ی اخیر ({n})",
    "Open chat": "باز کردن گفتگو", "Open message": "باز کردن پیام", "Team meeting": "جلسه‌ی تیم", "Open messages": "پیام‌های باز", "Couldn’t load people. Try again.": "آدم‌ها بارگذاری نشدند. دوباره امتحان کنید.",
    "That didn’t work. Try again.": "نشد. دوباره امتحان کنید.", "Couldn’t load messages. Try again.": "پیام‌ها بارگذاری نشدند. دوباره امتحان کنید.",
    // ── reminders and alarm ──
    "Remind me": "یادم بینداز", "Remind me:": "یادم بینداز:", "In 1 hour": "یک ساعت دیگر", "Tonight 21:00": "امشب ۲۱:۰۰", "Tomorrow 10:00": "فردا ۱۰:۰۰",
    "Custom reminder time": "زمان دلخواه", "Reminder": "یادآور", "Upcoming reminders": "یادآورهای پیش رو", "Reminders, {n} upcoming": "یادآورها، {n} در پیش",
    "No reminder for this conversation.": "برای این گفتگو یادآوری نیست.",
    "No upcoming reminders. When a message mentions a time — “I’ll call you in an hour”, “send it by tonight” — jdot sets one automatically.": "یادآوری در پیش نیست. وقتی در پیامی زمانی گفته شود (مثلاً «یک ساعت دیگر زنگ می‌زنم»)، jdot خودش یادآور می‌گذارد.",
    "No upcoming reminders. Use “Remind me” on any message. With AI turned on, jdot also sets them automatically from times people mention.": "یادآوری در پیش نیست. روی هر گفتگو «یادم بینداز» را بزنید. با Claude، jdot خودش هم یادآور می‌گذارد.",
    "Reminder set for {t}.": "یادآور برای {t} گذاشته شد.", "That time doesn’t work. Pick a time in the future.": "این زمان گذشته است. زمانی در آینده انتخاب کنید.",
    "Couldn’t update the reminder. Try again.": "یادآور به‌روز نشد. دوباره امتحان کنید.",
    "Ringing — {t}": "در حال زنگ — {t}", "Snoozed — rings {t} (was due {d})": "به تعویق افتاد — {t} زنگ می‌زند (موعد {d} بود)", "rings {n} min before": "{n} دقیقه قبل زنگ می‌زند",
    "Was due {t}": "موعدش {t} بود", "Reminder: {t}": "یادآور: {t}", "{name}’s message": "پیام {name}", "at {t}": "ساعت {t}",
    "Snooze 10 min": "۱۰ دقیقه بعد", "Dismiss": "بستن", "Snoozed for 10 minutes.": "۱۰ دقیقه به تعویق افتاد.",
    "Call": "تماس", "Deadline": "ددلاین", "Meeting": "جلسه",
    // ── notifications menu ──
    "Desktop notifications": "نوتیفیکیشن دسکتاپ", "Notifications & Tempo": "نوتیفیکیشن و Tempo",
    "All messages (except low priority)": "همه‌ی پیام‌ها (به جز کم‌اهمیت)", "Urgent only": "فقط فوری", "Off": "خاموش", "On": "روشن",
    "Sound for urgent messages": "صدا برای پیام‌های فوری", "Ring for reminders": "زنگ برای یادآورها", "Don’t ring for reminders": "برای یادآورها زنگ نزن",
    "Send a test notification": "ارسال نوتیفیکیشن آزمایشی", "Notifications are working.": "نوتیفیکیشن کار می‌کند.",
    "Notifications only work in the desktop app.": "نوتیفیکیشن فقط در اپ دسکتاپ کار می‌کند.",
    "Notify me about every message": "برای هر پیام خبرم کن", "Notify me only about urgent messages": "فقط برای پیام‌های فوری خبرم کن", "Turn notifications off": "خاموش کردن نوتیفیکیشن",
    "Turn the urgent sound off": "خاموش کردن صدای فوری", "Turn the urgent sound on": "روشن کردن صدای فوری",
    "Sign out": "خروج", "Sign out of Tempo": "خروج از Tempo", "Sync now": "همگام‌سازی", "Syncing with Tempo…": "همگام‌سازی با Tempo…",
    "After you sign out, your messages and reminders stay on this computer for one day, then they’re deleted. Click Sign out again to confirm.": "بعد از خروج، پیام‌ها و یادآورهای شما یک روز روی این کامپیوتر می‌مانند و بعد پاک می‌شوند. برای تأیید دوباره «خروج» را بزنید.",
    "Urgent — Test · jdot": "فوری — آزمایش · jdot", "Notification": "نوتیفیکیشن",
    "Can’t reach Tempo: {e}. Click to try now.": "Tempo در دسترس نیست: {e}. برای امتحان دوباره کلیک کنید.", "Last synced {t}. Click to sync now.": "آخرین همگام‌سازی {t}. برای همگام‌سازی کلیک کنید.",
    "Can’t reach Tempo right now. jdot keeps trying; anything that arrives meanwhile will show up once it’s back.": "الان به Tempo دسترسی نیست. jdot مدام امتحان می‌کند؛ هر چه در این فاصله برسد بعداً می‌آید.",
    "Can’t reach Tempo — retrying": "Tempo در دسترس نیست — دوباره امتحان می‌کند",
    "Claude isn’t signed in on this computer any more, so new messages aren’t summarized. ": "Claude روی این کامپیوتر دیگر وارد نیست، پس پیام‌های تازه خلاصه نمی‌شوند. ",
    "Sign in to Claude again": "ورود دوباره به Claude",
    "You’ve reached your Claude usage limit for now, so new messages aren’t summarized. Messages and notifications still arrive.": "سقف استفاده‌ی Claude فعلاً پر شده، پس پیام‌های تازه خلاصه نمی‌شوند. پیام‌ها و نوتیفیکیشن‌ها همچنان می‌آیند.",
    // ── sign in ──
    "Connect to Tempo": "اتصال به Tempo", "Sign in with Tempo": "ورود با Tempo", "Opening your browser…": "در حال باز کردن مرورگر…",
    "Finish signing in in your browser, then come back here.": "ورود را در مرورگر تمام کنید و برگردید.", "Waiting for sign-in…": "منتظر ورود…",
    "Open the sign-in page again": "باز کردن دوباره‌ی صفحه‌ی ورود", "Couldn’t open your browser.": "مرورگر باز نشد.",
    "Have an access token from Tempo?": "توکن دسترسی از Tempo دارید؟", "Access token": "توکن دسترسی", "Connect with token": "اتصال با توکن",
    "Paste the token first.": "اول توکن را بچسبانید.", "Only for testing. It stays encrypted on this computer.": "فقط برای تست. رمزگذاری‌شده روی همین کامپیوتر می‌ماند.",
    "jdot shows only your own Telegram chats, Figma comments and Plane tasks that Tempo already reads for you. Sign in with the same Google account you use for Tempo.": "jdot فقط چت‌های تلگرام، کامنت‌های فیگما و تسک‌های Plane خود شما را نشان می‌دهد که Tempo برایتان می‌خواند. با همان حساب گوگلی وارد شوید که در Tempo دارید.",
    "Nothing goes through a jdot server. Your messages are stored only on this computer.": "هیچ چیز از سرور jdot رد نمی‌شود. پیام‌های شما فقط روی این کامپیوتر ذخیره می‌شوند.",
    "jdot couldn’t start its inbox. Quit and open it again.": "jdot نتوانست صندوق را باز کند. ببندید و دوباره باز کنید.",
    // ── settings ──
    "Close": "بستن", "Tempo": "Tempo", "Status": "وضعیت", "Last sync": "آخرین همگام‌سازی", "Server": "سرور", "Connected": "وصل", "Not yet": "هنوز نه",
    "Waiting for Tempo…": "منتظر Tempo…", "from your Tempo": "از Tempo شما", "Signed in as {name}.": "وارد شده با {name}.", "you": "شما",
    "jdot runs only on this computer. It reads your events from Tempo with your own sign-in and keeps them here.": "jdot فقط روی این کامپیوتر اجرا می‌شود. رویدادهای شما را با ورود خودتان از Tempo می‌خواند و همین‌جا نگه می‌دارد.",
    "Only on this computer": "فقط روی این کامپیوتر", "Version {v}": "نسخه‌ی {v}", "Check for updates": "بررسی به‌روزرسانی", "Checking…": "در حال بررسی…",
    "Couldn’t check for updates. Try again later.": "به‌روزرسانی بررسی نشد. بعداً امتحان کنید.", "You have the latest version ({v}).": "آخرین نسخه را دارید ({v}).",
    "AI summaries and reminders": "خلاصه و یادآور با هوش مصنوعی",
    "jdot summarises each conversation, marks what’s urgent and sets reminders for times people mention (“I’ll call you in an hour”). It uses only your own Claude, so team chats never go to another AI service. Without it you still get every message and notification.": "jdot هر گفتگو را خلاصه می‌کند، فوری‌ها را مشخص می‌کند و برای زمان‌هایی که گفته می‌شود یادآور می‌گذارد. فقط از Claude خود شما استفاده می‌کند، پس چت‌های تیم به سرویس دیگری نمی‌رود.",
    "Use my Claude subscription": "استفاده از اشتراک Claude خودم", "Recommended": "پیشنهادی",
    "Runs Claude Code on this computer with your own Claude plan (Pro or higher). You sign in on Claude’s own page; jdot never sees your Claude login.": "Claude Code را با پلن Claude خودتان (Pro یا بالاتر) روی همین کامپیوتر اجرا می‌کند. ورود در صفحه‌ی خود Claude است و jdot اطلاعات ورود شما را نمی‌بیند.",
    "Checking Claude Code on this computer…": "در حال بررسی Claude Code روی این کامپیوتر…", "Claude Code isn’t installed yet. jdot installs it for you.": "Claude Code هنوز نصب نیست. jdot برایتان نصبش می‌کند.",
    "Claude Code is installed but not signed in.": "Claude Code نصب است ولی وارد نشده.", "Installing Claude Code from Anthropic. This takes a minute or two…": "در حال نصب Claude Code از Anthropic. یکی دو دقیقه طول می‌کشد…",
    "A Terminal window opened and your browser is showing Claude’s sign-in page. Sign in there, then come back. This updates by itself.": "یک پنجره‌ی ترمینال باز شد و مرورگر صفحه‌ی ورود Claude را نشان می‌دهد. آنجا وارد شوید و برگردید. این بخش خودش به‌روز می‌شود.",
    "Claude Code isn’t signed in, so messages aren’t summarized.": "Claude Code وارد نشده، پس پیام‌ها خلاصه نمی‌شوند.", "Claude is off for jdot.": "Claude برای jdot خاموش است.",
    "Claude Code is signed in on this computer{who}.": "Claude Code روی این کامپیوتر وارد است{who}.", "✓ Connected to Claude{who}. New messages are summarized with your plan.": "✓ به Claude وصل است{who}. پیام‌های تازه با پلن شما خلاصه می‌شوند.",
    "Use Claude": "استفاده از Claude", "Stop using Claude": "قطع استفاده از Claude", "Sign in to Claude": "ورود به Claude", "Cancel": "لغو",
    "Couldn’t start. Try again.": "شروع نشد. دوباره امتحان کنید.", "Claude is on. New messages will be summarized.": "Claude روشن شد. پیام‌های تازه خلاصه می‌شوند.",
    "What jdot knows about your work": "آنچه jdot از کار شما می‌داند",
    "Notes Claude uses when it summarises and picks what’s urgent, like “Ale is my lead” or “DSG tasks come first”. You can also add them by telling Ask jdot.": "یادداشت‌هایی که Claude موقع خلاصه‌کردن و تشخیص فوری‌ها استفاده می‌کند، مثل «Ale لید من است». با «از jdot بپرس» هم می‌توانید اضافه کنید.",
    "No notes yet.": "هنوز یادداشتی نیست.", "Add a note…": "یادداشت بنویسید…", "New note": "یادداشت تازه", "Add": "افزودن", "Remove": "حذف", "Remove note: {t}": "حذف یادداشت: {t}",
    "Summarise a group chat once it’s quiet for": "گفتگوی گروهی را خلاصه کن بعد از سکوتِ", "minutes": "دقیقه",
    "Group chats are summarised after {n} quiet minute.": "گفتگوهای گروهی بعد از {n} دقیقه سکوت خلاصه می‌شوند.", "Group chats are summarised after {n} quiet minutes.": "گفتگوهای گروهی بعد از {n} دقیقه سکوت خلاصه می‌شوند.",
    "Names people call you in group chats": "اسم‌هایی که در گروه‌ها شما را با آن صدا می‌زنند",
    "Group messages reach Open when they reply to you, @mention you or use one of these names. Your Tempo name is always included.": "پیام گروهی وقتی به «باز» می‌آید که به شما ریپلای شود، منشن شوید یا یکی از این اسم‌ها بیاید. اسم Tempo شما همیشه حساب است.",
    "e.g. Jahan, جهان, @itsjahan": "مثلاً Jahan، جهان، @itsjahan", "Saved. New group messages with these names reach Open.": "ذخیره شد. پیام‌های گروهی با این اسم‌ها به «باز» می‌آیند.",
    "Couldn’t save. Try again.": "ذخیره نشد. دوباره امتحان کنید.",
    "Language": "زبان", "App language": "زبان برنامه", "Summary language": "زبان خلاصه‌ها", "English": "English", "Persian": "فارسی",
    "Summaries are written in this language from now on. The app’s own language is separate.": "از این به بعد خلاصه‌ها به این زبان نوشته می‌شوند. زبان خود برنامه جداست.",
    "Menus and buttons.": "منوها و دکمه‌ها.",
    // ── update ──
    "Update to new version": "به‌روزرسانی به نسخه‌ی جدید", "Downloading the update": "در حال دانلود به‌روزرسانی", "Downloading the new version. Keep jdot open.": "در حال دانلود نسخه‌ی جدید. jdot را باز نگه دارید.",
    "Downloading… {n}%": "در حال دانلود… {n}٪", "Installing…": "در حال نصب…", "Installing. jdot will close and open again by itself in a few seconds.": "در حال نصب. jdot چند ثانیه‌ی دیگر خودش بسته و دوباره باز می‌شود.",
    "Restarting jdot…": "در حال راه‌اندازی دوباره‌ی jdot…", "Try again": "دوباره امتحان کنید", "The update didn’t finish: {e}": "به‌روزرسانی تمام نشد: {e}",
    "jdot {v} is ready. You need to update to keep using jdot. It takes about a minute, and jdot restarts by itself.": "jdot {v} آماده است. برای ادامه‌ی استفاده باید به‌روزرسانی کنید. حدود یک دقیقه طول می‌کشد و jdot خودش دوباره باز می‌شود.",
    // ── Ask jdot ──
    "Answers from your inbox with your Claude. Nothing changes until you confirm it.": "با Claude خودتان از صندوقتان جواب می‌دهد. تا تأیید نکنید چیزی عوض نمی‌شود.",
    "Ask about your chats and tasks, set reminders, tell jdot what matters to you, or change how it works.": "درباره‌ی گفتگوها و تسک‌ها بپرسید، یادآور بگذارید، بگویید چه چیزی برایتان مهم است یا رفتار jdot را تغییر دهید.",
    "Ask about your chats, or tell jdot what to do…": "درباره‌ی گفتگوها بپرسید یا بگویید jdot چه کند…", "Ask jdot uses your own Claude subscription.": "«از jdot بپرس» از اشتراک Claude خود شما استفاده می‌کند.",
    "Ask jdot (Ctrl/⌘ + J)": "از jdot بپرس (Ctrl/⌘ + J)", "Your question": "سؤال شما", "Send": "ارسال", "Clear": "پاک کردن", "Clear this chat": "پاک کردن این گفتگو",
    "jdot is thinking": "jdot در حال فکر کردن است", "Apply": "اعمال", "Skip": "رد کردن", "Skipped": "رد شد", "✓ Done": "✓ انجام شد",
    "What do I need to do today?": "امروز چه کارهایی دارم؟", "What is Amir waiting on from me?": "Amir منتظر چه چیزی از من است؟",
    "Remind me to send the loops to Ale at 9pm": "ساعت ۹ شب یادم بینداز لوپ‌ها را برای Ale بفرستم", "Ale is my lead — treat his messages as urgent": "Ale لید من است — پیام‌هایش را فوری حساب کن",
    "Reminder: {t}": "یادآور: {t}", "Cancel reminder: {t}": "لغو یادآور: {t}", "Remember: ": "به خاطر بسپار: ", "Forget: ": "فراموش کن: ",
    "Done: {t}": "انجام شد: {t}", "asked by {name}": "خواسته‌ی {name}", "Mark the conversation with {name} done": "گفتگو با {name} انجام شد",
    "Reopen the conversation with {name}": "گفتگو با {name} دوباره باز شود", "Mute {name} (no notifications)": "بی‌صدا کردن {name} (بدون نوتیفیکیشن)", "Unmute {name}": "صدادار کردن {name}",
    "Summarise chats after {n} quiet minute": "خلاصه‌کردن بعد از {n} دقیقه سکوت", "Summarise chats after {n} quiet minutes": "خلاصه‌کردن بعد از {n} دقیقه سکوت",
    "Open it": "باز کن", "Nothing needed": "کاری لازم نیست", "Claude found nothing you need to do or answer here, so it isn’t in Open": "Claude چیزی پیدا نکرد که لازم باشد انجام دهید یا جواب بدهید، برای همین در «باز» نیست", "Copy": "کپی", "Copied": "کپی شد", "Copy {t}": "کپی {t}", "text": "متن", "Text to copy": "متن برای کپی",
    "A few questions about your work": "چند سؤال درباره‌ی کارتان",
    "A group message reaches Open when it replies to you, @mentions you or uses one of these names. jdot filled these in from your Tempo account; remove any that aren’t you and add nicknames.": "پیام گروهی وقتی به «باز» می‌آید که به شما ریپلای شود، منشن شوید یا یکی از این اسم‌ها بیاید. jdot این‌ها را از حساب Tempo پر کرده؛ هر کدام شما نیستید را حذف و اسم‌های خودمانی را اضافه کنید.",
    "A notification": "یک نوتیفیکیشن",
    "Add a Plane project": "افزودن پروژه‌ی Plane",
    "Add a project, e.g. DSG": "افزودن پروژه، مثلاً DSG",
    "Anything else Claude should know? (optional)": "چیز دیگری که Claude باید بداند؟ (اختیاری)",
    "Anything my lead asks": "هر چیزی که لیدم بخواهد",
    "App in English": "برنامه انگلیسی",
    "App in Persian": "برنامه فارسی",
    "Calls and meetings": "تماس‌ها و جلسه‌ها",
    "Claude": "Claude",
    "Claude connected: chats are summarized with your plan": "Claude وصل است: گفتگوها با پلن شما خلاصه می‌شوند",
    "Claude knows {n} things about your work": "Claude {n} نکته درباره‌ی کارتان می‌داند",
    "Claude not connected yet: you’ll see the messages instead of summaries": "Claude هنوز وصل نیست: به جای خلاصه، پیام‌ها را می‌بینید",
    "Claude only reads and answers: no tools, no files, nothing else on your computer": "Claude فقط می‌خواند و جواب می‌دهد: بدون ابزار، بدون فایل، بدون دسترسی به چیز دیگری روی کامپیوتر",
    "Claude uses your answers when it decides what’s urgent. They’re saved as notes you can edit later.": "Claude موقع تشخیص فوری‌ها از جواب‌های شما استفاده می‌کند. به شکل یادداشت ذخیره می‌شوند و بعداً قابل ویرایش‌اند.",
    "Connect your Claude": "Claude خودتان را وصل کنید",
    "Continue": "ادامه",
    "Dark": "تیره",
    "Dark is Tempo’s own theme. You can switch any time from the top bar.": "تم تیره همان تم Tempo است. هر وقت خواستید از نوار بالا عوضش کنید.",
    "Deadlines today": "ددلاین‌های امروز",
    "Deadlines, calls, blockers": "ددلاین، تماس، مانع کار",
    "Direct chats, mentions and comments (not low priority)": "چت مستقیم، منشن و کامنت (به جز کم‌اهمیت)",
    "Everything that needs me": "هر چیزی که با من کار دارد",
    "Figma comments on my files": "کامنت‌های فیگما روی فایل‌های من",
    "Group chats reach Open when they mention you as: {names}": "گفتگوهای گروهی وقتی به «باز» می‌آیند که شما را این‌طور صدا بزنند: {names}",
    "Here’s how jdot will work for you. Everything can be changed later in Tempo & AI.": "jdot این‌طور برایتان کار می‌کند. همه‌چیز بعداً در «Tempo و هوش مصنوعی» قابل تغییر است.",
    "In a group chat": "در یک چت گروهی",
    "I’ll check jdot myself": "خودم jdot را چک می‌کنم",
    "Let’s set it up for you. It takes about a minute, and you can change everything later in Tempo & AI.": "بیایید برایتان تنظیمش کنیم. حدود یک دقیقه طول می‌کشد و بعداً هم در «Tempo و هوش مصنوعی» قابل تغییر است.",
    "Light": "روشن",
    "Look": "ظاهر",
    "Menus and buttons in English": "منوها و دکمه‌ها انگلیسی",
    "No notifications. Chats still collect in Open.": "نوتیفیکیشن نمی‌آید. گفتگوها همچنان در «باز» جمع می‌شوند.",
    "Nothing yet": "هنوز چیزی نیست",
    "Notifications": "نوتیفیکیشن‌ها",
    "Notifications for everything that needs you": "نوتیفیکیشن برای هر چیزی که با شما کار دارد",
    "Notifications off": "نوتیفیکیشن خاموش",
    "Notifications only for urgent chats": "نوتیفیکیشن فقط برای گفتگوهای فوری",
    "Only urgent": "فقط فوری",
    "Open jdot": "باز کردن jdot",
    "Pick a look": "ظاهر را انتخاب کنید",
    "Plane links": "لینک‌های Plane",
    "Preview": "پیش‌نمایش",
    "Production or payment problems": "مشکل پروداکشن یا پرداخت",
    "Soft paper white": "سفید ملایم",
    "Step {n} of {m}": "مرحله‌ی {n} از {m}",
    "Summaries in English": "خلاصه‌ها انگلیسی",
    "Summarise a group chat once it’s been quiet for": "گفتگوی گروهی را خلاصه کن بعد از سکوتِ",
    "Task ids from these (e.g. DSG-66) become links to Plane.": "شماره‌ی تسک‌های این پروژه‌ها (مثل DSG-66) به Plane لینک می‌شوند.",
    "Uses your own Claude plan (Pro or higher)": "از پلن Claude خودتان استفاده می‌کند (Pro یا بالاتر)",
    "Warm near-black, like Tempo": "مشکی گرم، مثل Tempo",
    "Welcome to jdot": "به jdot خوش آمدید",
    "What Claude will know": "آنچه Claude خواهد دانست",
    "What do people call you?": "شما را چه صدا می‌زنند؟",
    "What should count as urgent?": "چه چیزی فوری حساب شود؟",
    "When it’s summarised": "کی خلاصه می‌شود",
    "Who do you report to?": "به چه کسی گزارش می‌دهید؟",
    "With Claude": "با Claude",
    "Without Claude": "بدون Claude",
    "You sign in on Claude’s own page; jdot never sees your login": "در صفحه‌ی خود Claude وارد می‌شوید؛ jdot اطلاعات ورودتان را نمی‌بیند",
    "Your Plane projects": "پروژه‌های Plane شما",
    "Your inbox": "صندوق شما",
    "Your work": "کار شما",
    "You’re all set": "همه‌چیز آماده است",
    "You’re all set. Chats show up here once they’re summarized.": "همه‌چیز آماده است. گفتگوها بعد از خلاصه شدن اینجا می‌آیند.",
    "e.g. Ale": "مثلاً Ale",
    "e.g. DSG tasks come first; I’m off on Fridays": "مثلاً تسک‌های DSG اولویت دارند؛ جمعه‌ها کار نمی‌کنم",
    "jdot reads each chat with your own Claude and gives you a short summary, what’s urgent and reminders for times people mention. Your chats never go to any other AI service.": "jdot هر گفتگو را با Claude خودتان می‌خواند و یک خلاصه‌ی کوتاه، فوری‌ها و یادآور زمان‌هایی که گفته می‌شود را به شما می‌دهد. گفتگوهای شما به هیچ سرویس هوش مصنوعی دیگری نمی‌رود.",
    "jdot tells you when a chat that needs you has been summarized, not on every message.": "jdot وقتی خبرتان می‌کند که گفتگویی که با شما کار دارد خلاصه شده باشد، نه برای هر پیام.",
    "summaries in English": "خلاصه‌ها انگلیسی",
    "summaries in Persian": "خلاصه‌ها فارسی",
    "{n} min": "{n} دقیقه",
    "{n} min quiet": "{n} دقیقه سکوت",
    "→ Open": "← باز",
    "Run setup again": "اجرای دوباره‌ی راه‌اندازی",
    "Skip setup": "رد کردن راه‌اندازی",
    "Back": "قبلی",
    "Later": "بعداً",
    "Setup steps": "مراحل راه‌اندازی",
    "jdot fills these in from your Tempo account and from how people write to you. A group message reaches Open when it replies to you, @mentions you or uses one of these names. Remove any that aren’t you.": "jdot این‌ها را خودش از حساب Tempo و از طرز صدا زدن شما در چت‌ها پر می‌کند. پیام گروهی وقتی به «باز» می‌آید که به شما ریپلای شود، منشن شوید یا یکی از این اسم‌ها بیاید. هر کدام که شما نیستید را حذف کنید.",
    "Add a name…": "افزودن اسم…", "Add a name": "افزودن اسم", "Your names": "اسم‌های شما", "Remove {t}": "حذف {t}", "Filling in from your Tempo account…": "در حال پر شدن از حساب Tempo…",
    "From your Tempo account": "از حساب Tempo", "Suggested by Claude from your name": "پیشنهاد Claude از روی اسم شما", "Seen in your chats": "دیده‌شده در چت‌ها", "Added by you": "اضافه‌شده توسط شما", "Open {id} in Plane": "باز کردن {id} در Plane",
    "Summaries are in Persian now. Today’s open chats are summarized again.": "خلاصه‌ها فارسی شد. گفتگوهای باز امروز دوباره خلاصه می‌شوند.",
    "Summaries are in English now. Today’s open chats are summarized again.": "خلاصه‌ها انگلیسی شد. گفتگوهای باز امروز دوباره خلاصه می‌شوند.",
  };

  const digits = (s) => String(s).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]);
  function T(str, vars) {
    const fa = lang === "fa";
    let out = fa && FA[str] != null ? FA[str] : String(str);
    if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? (fa && typeof vars[k] === "number" ? digits(vars[k]) : String(vars[k])) : m));
    return out;
  }
  window.jdotT = T;
  window.jdotSetLang = (l) => { try { localStorage.setItem("td_lang", l === "fa" ? "fa" : "en"); } catch {} };
  if (lang !== "fa") return;

  // ── Persian: swap fixed text as it appears ──
  const MENTION = /^(.+) (mentioned|replied to) you$/;
  const skip = (n) => { const e = n.nodeType === 1 ? n : n.parentElement; return !e || !!e.closest('[dir="auto"], [dir="rtl"]:not(html), [data-raw], script, style, textarea, input, kbd, code'); };
  function tText(s) {
    const k = s.trim(); if (!k) return null;
    let v = FA[k];
    if (v == null) { const m = k.match(MENTION); if (m) v = T(m[2] === "mentioned" ? "{name} mentioned you" : "{name} replied to you", { name: m[1] }); }
    if (v == null && /^\d+$/.test(k)) v = digits(k);
    if (v == null) return null;
    return s.replace(k, v);
  }
  const ATTRS = ["title", "aria-label", "placeholder", "alt"];
  function walk(root) {
    if (root.nodeType === 3) { if (!skip(root)) { const v = tText(root.nodeValue); if (v != null && v !== root.nodeValue) root.nodeValue = v; } return; }
    if (root.nodeType !== 1 || skip(root)) return;
    for (const a of ATTRS) if (root.hasAttribute(a)) { const v = tText(root.getAttribute(a)); if (v != null) root.setAttribute(a, v); }
    if (root.tagName === "INPUT" && root.placeholder) { const v = tText(root.placeholder); if (v != null) root.placeholder = v; }
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let n; while ((n = tw.nextNode())) {
      if (n.nodeType === 1) {
        if (n.matches('[dir="auto"], [dir="rtl"]:not(html), [data-raw], script, style, textarea, kbd, code')) continue;
        for (const a of ATTRS) if (n.hasAttribute(a)) { const v = tText(n.getAttribute(a)); if (v != null) n.setAttribute(a, v); }
      } else if (!skip(n)) { const v = tText(n.nodeValue); if (v != null && v !== n.nodeValue) n.nodeValue = v; }
    }
  }
  let busy = false;
  const mo = new MutationObserver((list) => {
    if (busy) return; busy = true;
    try {
      for (const m of list) {
        if (m.type === "childList") m.addedNodes.forEach(walk);
        else if (m.type === "characterData") walk(m.target);
        else if (m.type === "attributes" && ATTRS.includes(m.attributeName) && !skip(m.target)) { const v = tText(m.target.getAttribute(m.attributeName) || ""); if (v != null && v !== m.target.getAttribute(m.attributeName)) m.target.setAttribute(m.attributeName, v); }
      }
    } finally { mo.takeRecords(); busy = false; }
  });
  const start = () => {
    for (const f of document.querySelectorAll("input[placeholder], textarea[placeholder]")) { const v = tText(f.placeholder); if (v != null) f.placeholder = v; }
    walk(document.body); mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS }); };
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();
