// Content banks: daily questions (64), goal templates, date jar, letter templates.
// Location lives in lib/geo.js + data-geo/ (country -> state -> city picker,
// GeoNames CC BY 4.0). CITIES below is the old 32-city list, kept only so
// legacy clients/meta consumers do not break — it is NOT the picker any more.
const QUESTIONS = [
"What small thing did I do recently that made you feel chosen?",
"When did you first know this was more than ordinary?",
"What does a perfect ordinary Tuesday with me look like?",
"Which of my habits secretly makes you smile?",
"What are you carrying quietly right now that I can help hold?",
"If we had one free day in my city, where would you take me first?",
"What compliment from me do you still replay in your head?",
"What should we protect about us, no matter how busy life gets?",
"Describe our love in one weather forecast.",
"What did you learn about me this month that surprised you?",
"Which meal should become 'our meal' and why?",
"What fear about the future feels smaller when we talk about it?",
"When do you feel closest to me: talking, laughing, praying/reflecting, or just being near?",
"What is one tiny luxury you'd love us to afford one day?",
"Which song feels like us right now?",
"What boundary helps you feel safest with me?",
"If we wrote a letter to ourselves in five years, what must it say?",
"What is the kindest thing you've seen me do for someone else?",
"How do you most like to be comforted after a hard day?",
"What adventure, big or small, should go on our list this year?",
"Which photo of us would you frame, and what does it hold?",
"What do you wish people understood about our relationship?",
"When I say your special name, what does it do to you?",
"What part of your childhood do you want our future home to keep?",
"What's one thing we should stop postponing?",
"If money were no object for one weekend, where are we waking up?",
"What does 'home' mean to you when we're apart?",
"Which of my dreams do you believe in most fiercely?",
"How can I pray for / think of you specifically this week?",
"What made you laugh hardest with me recently?",
"What is a question you wish I'd ask you more often?",
"Describe the moment you felt proudest of us.",
"What tradition should we start that only belongs to us?",
"If we swapped cities for a week, what would you do first in mine?",
"What does respect look like to you in an argument?",
"Which small debt of gratitude do you owe me that you've never said?",
"What are you most looking forward to in the next 90 days with me?",
"When did distance (or busyness) teach us something good?",
"What would you cook for me to say 'I love you' without words?",
"Which of your qualities do you hope rubs off on me?",
"What's one thing about your body/health you want us to care for together?",
"If our love had a house, which room are we building this season?",
"What did your parents/elders get right about love that we should copy?",
"And what should we deliberately do differently?",
"What's a secret hope you haven't said out loud yet?",
"How do you want to celebrate our next anniversary, honestly?",
"What does a good apology from me sound like to you?",
"Which place in the world is calling both our names?",
"What is one way I can make your mornings softer?",
"Tell me about a time you felt truly seen by me.",
"What should our shared money goal be this year, and why that one?",
"If we had a couple superpower, what would it be?",
"What's the bravest thing love has asked of you so far?",
"Which friend or mentor strengthens us, and how do we thank them?",
"What does rest look like for you, and how do I guard it?",
"When you're stressed, what should I never do — and always do?",
"What's one skill you'd love us to learn side by side?",
"Describe our first meeting from your side, one detail I may not know.",
"What are you grateful for in me today, specifically?",
"If tonight we could teleport anywhere for dinner, where and what?",
"What promise do you want to renew to me this week?",
"How will we know this year was a good year for us?",
"What little ritual before sleep would make you feel close?",
"Finish this: 'I chose you, and I'd choose you again because…'"
];
const CITIES = [
["Lagos","Nigeria","Africa/Lagos",6.5244,3.3792],["Ibadan","Nigeria","Africa/Lagos",7.3775,3.947],
["Abuja","Nigeria","Africa/Lagos",9.0765,7.3986],["Accra","Ghana","Africa/Accra",5.6037,-0.187],
["Nairobi","Kenya","Africa/Nairobi",-1.2921,36.8219],["Johannesburg","South Africa","Africa/Johannesburg",-26.2041,28.0473],
["London","United Kingdom","Europe/London",51.5074,-0.1278],["Manchester","United Kingdom","Europe/London",53.4808,-2.2426],
["Dublin","Ireland","Europe/Dublin",53.3498,-6.2603],["Paris","France","Europe/Paris",48.8566,2.3522],
["Berlin","Germany","Europe/Berlin",52.52,13.405],["Amsterdam","Netherlands","Europe/Amsterdam",52.3676,4.9041],
["Madrid","Spain","Europe/Madrid",40.4168,-3.7038],["Lisbon","Portugal","Europe/Lisbon",38.7223,-9.1393],
["Toronto","Canada","America/Toronto",43.6532,-79.3832],["Vancouver","Canada","America/Vancouver",49.2827,-123.1207],
["New York","United States","America/New_York",40.7128,-74.006],["Houston","United States","America/Chicago",29.7604,-95.3698],
["Atlanta","United States","America/New_York",33.749,-84.388],["Los Angeles","United States","America/Los_Angeles",34.0522,-118.2437],
["Chicago","United States","America/Chicago",41.8781,-87.6298],["São Paulo","Brazil","America/Sao_Paulo",-23.5505,-46.6333],
["Mexico City","Mexico","America/Mexico_City",19.4326,-99.1332],["Mumbai","India","Asia/Kolkata",19.076,72.8777],
["Delhi","India","Asia/Kolkata",28.7041,77.1025],["Karachi","Pakistan","Asia/Karachi",24.8608,67.0011],
["Dhaka","Bangladesh","Asia/Dhaka",23.8103,90.4125],["Manila","Philippines","Asia/Manila",14.5995,120.9842],
["Jakarta","Indonesia","Asia/Jakarta",-6.2088,106.8456],["Dubai","UAE","Asia/Dubai",25.2048,55.2708],
["Sydney","Australia","Australia/Sydney",-33.8688,151.2093],["Kingston","Jamaica","America/Jamaica",17.9712,-76.7936]
].map(([city,country,tz,lat,lon])=>({city,country,tz,lat,lon}));
const distanceKm=(a,b)=>require('./geo').distanceKm(a,b); // null unless both have real coords
const GOAL_CATEGORIES=["devotion","finance","career","health","home","family","communication","learning","travel","wedding prep"];
const GOAL_TEMPLATES=[
{category:"devotion",title:"Pray / reflect together 10 minutes, 3 mornings a week"},
{category:"finance",title:"Save together toward our next big step"},
{category:"finance",title:"Weekly money check-in, no blame, 20 minutes"},
{category:"career",title:"Each share one career win and one ask every Sunday"},
{category:"health",title:"Walk together (or on call) 8,000 steps, 4 days a week"},
{category:"health",title:"Sleep by our agreed time on weeknights"},
{category:"home",title:"Make one corner of home beautiful this month"},
{category:"family",title:"Call both families together once a week"},
{category:"communication",title:"No phones for the first 30 minutes when we talk"},
{category:"communication",title:"Weekly review: grateful, hard, hopeful"},
{category:"learning",title:"Read the same book, one chapter a week"},
{category:"learning",title:"Learn 20 phrases of a new language together"},
{category:"travel",title:"Plan and save for our next trip together"},
{category:"wedding prep",title:"Wedding savings + vendor shortlist, one step a week"}];
const DATE_JAR=["Cook a new recipe together on video call, same dish, two kitchens.",
"Sunset walk + voice notes about your week.","Bookshop date: pick a book for each other, no explaining until coffee.",
"Street-food crawl in your city; send photos of every bite.",
"Same film, same start time, live reactions by chat.","Picnic with foods from each other's childhood.",
"Photo walk: 10 photos that say 'I wish you were here'.","Breakfast date at dawn in their timezone, dinner in yours.",
"Dance to a playlist of songs from the year you met.","Market challenge: build a meal under an agreed budget.",
"Write each other a letter by hand and read them aloud.","Stargazing / rooftop tea and three wishes each.",
"Recreate your first date as closely as you can.","Museum or gallery, each pick one piece that is 'us'.",
"Game night: Ludo, loser makes the winner's favourite drink next time."];
const LETTER_TEMPLATES={
"miss-you":{title:"I miss you",intro:"Distance is loud today, so I made you something quiet.",questions:["What did you miss most about me today?","When we next meet, what's the first thing we do?","Pick a song I should play when I think of you."]},
"sorry":{title:"I'm sorry",intro:"I have been thinking, and I owe you softness, not excuses.",questions:["What do you most need me to understand?","What would repair look like to you this week?","Can we talk tonight — what time suits you?"]},
"birthday":{title:"Happy birthday, my love",intro:"Today the world celebrates the day my favourite person arrived.",questions:["What is one wish for this year I can help make true?","Which memory of us should we top this year?","Cake choice: defend it."]},
"be-mine":{title:"Will you be mine?",intro:"I have a question, and I dressed it up properly.",questions:["Will you be mine? (Yes / Yes, but make me laugh first)","What should our first official date be?","What name may only I call you?"]},
"just-because":{title:"Just because",intro:"No occasion. You are the occasion.",questions:["What made you smile today?","Rate this letter's romance out of 10.","What should we do this weekend?"]}};
// Romantic in-game lines — tap to send during Ludo. Specific, never generic.
const ROMANTIC_LINES={
capture:["You captured my piece, but you already captured my heart — so who really lost?",
  "Take that piece. You already took my whole heart, what's one more?",
  "Sent back to base by my own love. The betrayal is beautiful.",
  "You hunt my pieces like you hunted my heart — patiently, then all at once.",
  "Fine, take it. I'll come back for it, the way I always come back to you.",
  "That capture hurt. Kiss it better when I see you."],
flirty:["Roll well, fine thing. I'm watching more than the board.",
  "If I win, I choose the film. If you win, I still get to sit beside you.",
  "Your turn, my love. Take your time — I like looking at you thinking.",
  "Every six you roll makes you more attractive. It's science.",
  "Play gently with me tonight. Or don't. I like both versions of you.",
  "That dice loves you almost as much as I do. Almost."],
sweet:["Win or lose, you're still my favourite person to lose to.",
  "I would cross this whole board just to sit on your side.",
  "Home is not the centre square. Home is wherever you are.",
  "Four pieces, one heart, and it's already yours.",
  "Whatever the dice say, I choose you again tomorrow.",
  "Playing with you is the prize. The board is just an excuse."],
teasing:["Bold move. Wrong, but bold. I love the confidence.",
  "Is that your strategy, or are you just distracting me with that face?",
  "You play Ludo like you flirt — dangerously well.",
  "I taught you nothing and yet you are beating me. Suspicious.",
  "Careful, my love. Winning too much makes you owe me a date.",
  "That piece was my favourite. We had plans. A future."],
encouragement:["Come on, my love, roll your six. I'm rooting for you even against me.",
  "Base is not the end. We always find our way back out, you and I.",
  "One good roll changes everything. Like the day you answered me.",
  "You're closer than you think. In the game too.",
  "Breathe. Roll. Whatever comes, we handle it together.",
  "Even your pieces know the way home to me."],
winning:["I'm winning, but honestly I'd trade this board for your smile.",
  "Victory tastes sweet, but you taste sweeter. Rematch?",
  "I won the game. You won me long ago, so we're even.",
  "Champion tonight, your servant tomorrow. Choose my punishment wisely."],
losing:["You beat me fair and square. My heart is yours, the trophy too.",
  "Losing to you is my favourite way to lose anything.",
  "Take the win, my love. I'll take the rematch and your hand.",
  "Defeated, but look at the winner — I chose well."]};
const GAME_STAKES=["Winner chooses our next date","Loser makes the winner's favourite drink",
  "Winner picks the film, loser brings the snacks","Loser writes a love letter this week",
  "Winner gets a back rub / foot rub","Loser plans a surprise, however small",
  "Winner chooses breakfast in bed menu","Loser sings the winner one song, badly and proudly"];
// Daily question: seeded permutation cycle — every question appears exactly
// once per 64-day cycle for a couple, then a fresh permutation. No repeats
// until the bank is exhausted (plain hash%64 repeated within weeks).
const crypto=require('crypto');
function permFor(seed,cycle){ const n=QUESTIONS.length; const order=[...Array(n).keys()];
  let h=crypto.createHash('sha256').update(String(seed)+':'+cycle).digest();
  let hi=0; const next=()=>{ if(hi>=h.length-4){ h=crypto.createHash('sha256').update(h).digest(); hi=0; }
    const v=h.readUInt32BE(hi); hi+=4; return v; };
  for(let i=n-1;i>0;i--){ const j=next()%(i+1); [order[i],order[j]]=[order[j],order[i]]; }
  return order; }
// Permutations are pure functions of (seed, cycle); cache a bounded number
// so /api/today does not re-derive two shuffles on every request.
const permCache=new Map();
function permCached(seed,cycle){ const key=String(seed)+':'+cycle;
  let p=permCache.get(key);
  if(!p){ p=permFor(seed,cycle);
    if(permCache.size>=512) permCache.clear();
    permCache.set(key,p); }
  return [...p]; } // copy: boundary swap below must not mutate the cache
const dayNumber=v=>{ const s=String(v??'').slice(0,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t=Date.parse(s+'T12:00:00Z');
  // Reject impossible dates (2026-13-45) that Date.parse would roll over.
  if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==s) return null;
  return Math.floor(t/864e5); };
function questionForDay(seed,day,anchorDay){ const n=QUESTIONS.length;
  // Never return undefined: a malformed day (or a legacy couple row with a
  // malformed created_at anchor) used to yield QUESTIONS[NaN], which then
  // failed the NOT NULL insert on answering. Bad anchor = unanchored;
  // bad day = today (UTC, matching the couple-day rule in server.js).
  const today=Math.floor(Date.now()/864e5);
  const epochDay=(dayNumber(day)??today)-(dayNumber(anchorDay)??0);
  const cycle=Math.floor(epochDay/n), pos=((epochDay%n)+n)%n;
  const order=permCached(seed,cycle);
  // No back-to-back repeat across the cycle boundary either.
  if(order[0]===permCached(seed,cycle-1)[n-1]) [order[0],order[1]]=[order[1],order[0]];
  return QUESTIONS[order[pos]]; }
module.exports={QUESTIONS,CITIES,distanceKm,GOAL_CATEGORIES,GOAL_TEMPLATES,DATE_JAR,LETTER_TEMPLATES,ROMANTIC_LINES,GAME_STAKES,questionForDay};
