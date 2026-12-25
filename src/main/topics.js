// v39: the fixed list of topics for "New mistakes". A mistake is filed under one
// of these rules; the AI chooses the id and never makes up a topic. Each language
// that is learned has its own list.
// [id, category, title, rule]

const EN = [
  ["the_specific", "articles", "“The” for something specific", "Use “the” when it is clear which one you mean, for example because an “of” phrase follows: the maintenance of a motor."],
  ["zero_article", "articles", "No article for things in general", "Use no article when you talk about something in general: society, crime, young people."],
  ["a_an", "articles", "“A” or “an” before one thing", "One countable noun needs “a” or “an” when it is mentioned for the first time: a grievance, an hour."],
  ["article_names", "articles", "Articles with names and places", "Some names take “the” (the Middle East, the Islamic Republic), most do not (Iran, Black Friday)."],
  ["article_phrases", "articles", "Fixed phrases with or without an article", "Some phrases are fixed: at first glance, in society, on the whole."],
  ["present", "tenses", "Present simple or present continuous", "Use the present simple for facts and results, and the continuous for what is going on right now."],
  ["past_or_perfect", "tenses", "Past simple or present perfect", "Use the past simple with a finished time, and the present perfect when the time is still open."],
  ["past_forms", "tenses", "Past tenses in a story", "Use the past simple for the main events and the past perfect for what had happened before."],
  ["future", "tenses", "Talking about the future", "Use “will”, “going to” or a present tense, depending on how sure or planned it is."],
  ["conditionals", "tenses", "Sentences with “if”", "Do not use “will” in the “if” part: If it rains, we will stay."],
  ["tense_mix", "tenses", "Staying in the same tense", "Do not change the tense in the middle of a sentence or story without a reason."],
  ["subject_verb", "agreement", "Subject and verb must match", "He makes, they make: the verb follows its subject, also when other words stand between them."],
  ["singular_plural", "agreement", "Singular or plural noun", "Use the plural for more than one: several prosecutions, the criminals' faces."],
  ["pronouns", "agreement", "The right pronoun", "A pronoun must match the person or thing it stands for."],
  ["prep_place", "prepositions", "Prepositions of place and movement", "Use “in” and “at” for a place, and “into” and “to” for a movement."],
  ["prep_time", "prepositions", "Prepositions of time", "At a time, on a day, in a month or year."],
  ["prep_after_word", "prepositions", "The preposition after a verb, noun or adjective", "Many words need one certain preposition: accused of, depend on, interested in."],
  ["prep_phrases", "prepositions", "Fixed phrases with a preposition", "Some phrases are fixed: on TV, on a voyage, at work, by law."],
  ["uncountable", "countability", "Uncountable nouns", "Uncountable nouns have no plural and take no “a”: evidence, advice, dissent."],
  ["word_order", "word_order", "Word order", "Subject, verb, object, then place and time. Adverbs like “often” stand before the main verb."],
  ["questions", "word_order", "Questions inside a sentence", "In a question inside a sentence, the subject comes before the verb: I know who he is."],
  ["joining", "sentence_structure", "Joining two sentences", "A comma alone cannot join two full sentences. Use a full stop, or a word like “and” or “because”."],
  ["missing_word", "sentence_structure", "A missing or extra word", "Every sentence needs a subject and a verb, and no word twice."],
  ["relative", "sentence_structure", "Who, which and that", "Use “who” for people and “which” or “that” for things, right after the noun."],
  ["ing_or_to", "other_grammar", "“To” or “-ing” after a word", "Some words take “to” (a decision to go), others take “-ing” (avoid going)."],
  ["passive", "other_grammar", "Active or passive", "Use be + past participle when something is done to the subject: they are served."],
  ["modals", "other_grammar", "Can, should, must", "After a modal verb, use the base form: he can go."],
  ["word_form", "other_grammar", "The right form of a word", "Choose the noun, verb, adjective or adverb that the sentence needs: prudence, prudent, prudently."],
  ["possessive", "other_grammar", "Possessive “'s” and “of”", "One owner takes 's, several owners take s': the child's room, the parents' room."],
  ["comparison", "other_grammar", "Comparing things", "As … as, the same … as, more … than."],
  ["repetition", "other_grammar", "Not repeating the same verb", "Use do, does or did instead of the same verb again: as others do."],
  ["word_choice", "word_choice", "The right word", "A word can look right and still mean something else. Check its exact meaning."],
  ["partners", "collocation", "Words that go together", "Some words always go together: bring a prosecution, sentence someone to death."],
  ["register", "register", "Formal or informal", "Use words that suit the reader: a friend, a teacher or a court."],
  ["spelling", "spelling", "Spelling", "Check words that look like another one: refuge, refugee."],
  ["capitals", "spelling", "Capital letters", "Names, countries, languages and the first word of a sentence start with a capital letter."],
  ["punctuation", "punctuation", "Commas and other punctuation", "Punctuation shows the reader where one idea ends and the next begins."],
  ["other", "other_grammar", "Other grammar", ""],
];

const DE = [
  ["gender", "articles", "Der, die or das", "Every noun has its own article. Learn it together with the noun."],
  ["article_use", "articles", "With or without an article", "Use “ein” for something new, “der, die, das” for something known, and no article for jobs and things in general."],
  ["case_verb", "other_grammar", "The case after a verb", "Many verbs need one certain case: helfen + Dativ, fragen + Akkusativ."],
  ["case_prep", "prepositions", "The case after a preposition", "Mit, bei, nach, von and zu take the Dativ; für, ohne, um, durch and gegen take the Akkusativ."],
  ["two_way", "prepositions", "In, an, auf: where or where to", "Where? takes the Dativ (in der Stadt). Where to? takes the Akkusativ (in die Stadt)."],
  ["genitive", "other_grammar", "Genitive", "The genitive shows whose it is: das Auto meines Vaters, wegen des Wetters."],
  ["adjective_end", "other_grammar", "Adjective endings", "The ending of an adjective depends on the article, the gender and the case."],
  ["prep_after_word", "prepositions", "The preposition after a verb, noun or adjective", "Many words need one certain preposition: warten auf, sich freuen über."],
  ["prep_phrases", "prepositions", "Fixed phrases with a preposition", "Some phrases are fixed: zu Hause, nach Hause, im Fernsehen."],
  ["perfect", "tenses", "Perfekt with haben or sein", "Verbs of movement and change take “sein”: ich bin gefahren. Most others take “haben”."],
  ["past", "tenses", "Past tenses", "Use the Perfekt when you speak, and the Präteritum in written stories and with war, hatte and modal verbs."],
  ["konjunktiv", "tenses", "Konjunktiv II", "Use wäre, hätte or würde for wishes, polite questions and what is not real."],
  ["verb_forms", "agreement", "The right verb form", "The verb follows its subject: ich fahre, er fährt."],
  ["plural", "agreement", "Singular or plural noun", "Learn the plural together with the noun: das Haus, die Häuser."],
  ["pronouns", "agreement", "The right pronoun", "A pronoun must match the person or thing it stands for, and its case."],
  ["verb_second", "word_order", "The verb in second place", "In a main sentence the verb stands in second place: Heute gehe ich nach Hause."],
  ["verb_end", "word_order", "The verb at the end", "After weil, dass, wenn and ob, the verb goes to the end."],
  ["word_order", "word_order", "Order inside the sentence", "The usual order is time, reason, manner, place."],
  ["separable", "word_order", "Separable verbs", "The first part goes to the end: Ich stehe um sieben auf."],
  ["infinitive_zu", "sentence_structure", "Infinitive with or without “zu”", "Most verbs need “zu” before a second verb; modal verbs do not."],
  ["joining", "sentence_structure", "Joining two sentences", "Join sentences with a word like und, aber, weil or deshalb, and the right word order after it."],
  ["missing_word", "sentence_structure", "A missing or extra word", "Every sentence needs a subject and a verb, and no word twice."],
  ["relative", "sentence_structure", "Relative clauses", "Der, die or das must match the noun, and the verb goes to the end."],
  ["reflexive", "other_grammar", "Verbs with “sich”", "Some verbs always need sich, mich or dich: ich freue mich."],
  ["passive", "other_grammar", "Active or passive", "The passive uses werden + Partizip II: Das Haus wird gebaut."],
  ["modals", "other_grammar", "Können, müssen, dürfen", "The second verb goes to the end in its basic form: Ich muss heute arbeiten."],
  ["negation", "other_grammar", "Nicht or kein", "Use kein before a noun without an article, and nicht everywhere else."],
  ["word_form", "other_grammar", "The right form of a word", "Choose the noun, verb or adjective that the sentence needs."],
  ["comparison", "other_grammar", "Comparing things", "So groß wie, größer als."],
  ["word_choice", "word_choice", "The right word", "A word can look right and still mean something else. Check its exact meaning."],
  ["partners", "collocation", "Words that go together", "Some words always go together: eine Entscheidung treffen."],
  ["register", "register", "Formal or informal", "Use Sie and formal words with people you do not know well."],
  ["spelling", "spelling", "Spelling", "Watch ie and ei, ss and ß, and double letters."],
  ["capitals", "spelling", "Capital letters", "All nouns start with a capital letter."],
  ["punctuation", "punctuation", "Commas and other punctuation", "A comma stands before weil, dass, wenn and relative clauses."],
  ["other", "other_grammar", "Other grammar", ""],
];

const LISTS = { en: EN, de: DE };
const make = (rows) => rows.map(([id, category, title, rule]) => ({ id, category, title, rule }));
const CACHE = {};

function list() {
  const code = require("./lang").active();
  const key = LISTS[code] ? code : "en";
  return CACHE[key] || (CACHE[key] = make(LISTS[key]));
}
const get = (id) => list().find((t) => t.id === id) || null;
const ids = () => list().map((t) => t.id);
/** The list as the marking AI gets it. */
const text = () => `TOPICS (id: what it covers)\n${list().map((t) => `${t.id}: ${t.title}${t.rule ? `. ${t.rule}` : ""}`).join("\n")}`;

module.exports = { list, get, ids, text, LISTS };
