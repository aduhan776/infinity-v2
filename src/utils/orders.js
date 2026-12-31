// Texts about an order (see context/OrdersContext.jsx).

// "Section 2 of 4 · Maths · 45 of 100 questions"
export const orderProgress = (order) => {
  const count = `${order.done} of ${order.total} questions`;
  return order.section.of > 1 ? `Section ${order.section.no} of ${order.section.of} · ${order.section.name} · ${count}` : count;
};

// What the student should know about a finished order; '' = nothing special.
export const orderNote = (order) => {
  if (order.status === 'failed') return order.message || 'It could not be built. Your NEUX were not charged.';
  const notes = [];
  if (order.missing > 0) notes.push(`${order.missing} of ${order.total} questions could not be built. ${order.refundedNeux} NEUX came back to you.`);
  if (order.skipped.length) notes.push(`Left out, practice not available yet: ${order.skipped.join(', ')} (not charged).`);
  return notes.join(' ');
};

export const NO_CONNECTION = 'We could not reach the server. Please check your connection and try again. You will not be charged twice.';
