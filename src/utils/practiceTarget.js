// What an order (POST /api/orders/...) needs to know about the topic a student
// picked in TopicMatcher (used by AI Labs and BrainFeed):
//   { offSyllabus: { subject, text } }  a topic outside our syllabus list
//   { subtopicIds, focusTag }           a part of one chapter ("cube")
//   { subtopicIds, crossTopic }         a topic across chapters ("battles")
//   { subtopicIds }                     a chapter, a topic, a whole subject
// How many questions come from which chapter is decided by the backend.
export const practiceTarget = (option) => {
  if (!option) return { subtopicIds: [] };
  if (option.kind === 'offSyllabus') return { offSyllabus: { subject: option.subject, text: option.text } };
  const target = { subtopicIds: option.subtopicIds || [] };
  if (option.focusTag) target.focusTag = option.focusTag;
  if (option.crossTopic) target.crossTopic = option.crossTopic;
  return target;
};
