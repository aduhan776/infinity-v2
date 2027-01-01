import React from 'react';
import katex from 'katex';

// inline: runs on inside a line of text (short preview in a list).
const LatexText = ({ text, compactSpacing = false, inline = false }) => {
  if (!text) return null;

  // 🧹 Optional: collapse 2+ consecutive blank lines down to one. Some
  // AI-generated questions with numbered statements (1. ... 2. ... 3. ...)
  // come with extra blank lines between each, which — combined with
  // `pre-wrap` below — renders as very tall gaps. Only applied where the
  // caller opts in, so normal question rendering elsewhere is untouched.
  const normalizedText = inline ? text.replace(/\s*\n\s*/g, ' ') : compactSpacing ? text.replace(/\n{2,}/g, '\n\n') : text;

  // 🚨 ROBUST MATCHING BOUNDARY: Strict paired expressions filtering pattern prevents currency line crashes
  const tokens = normalizedText.split(/(\$[^\$]+\$)/g);

  return (
    <span style={inline ? undefined : { whiteSpace: 'pre-wrap', display: 'inline-block', width: '100%' }}>
      {tokens.map((token, index) => {
        if (token.startsWith('$') && token.endsWith('$') && token.length > 2) {
          const rawMathExpression = token.slice(1, -1); // Extract inner syntax cleanly
          try {
            const html = katex.renderToString(rawMathExpression, { 
              throwOnError: false,
              trust: false // Restricts arbitrary external embedded components injections vectors
            });
            return <span key={index} dangerouslySetInnerHTML={{ __html: html }} />;
          } catch (err) {
            return <span key={index}>{token}</span>;
          }
        }
        // compactSpacing="half": a blank line is only half a line high (test screen).
        if (compactSpacing === 'half' && token.includes('\n\n')) {
          return (
            <span key={index}>
              {token.split('\n\n').map((part, i) => (
                <React.Fragment key={i}>{i > 0 && <span style={{ display: 'block', height: '0.55em' }} />}{part}</React.Fragment>
              ))}
            </span>
          );
        }
        return <span key={index}>{token}</span>;
      })}
    </span>
  );
};

// memo: the clock of a test draws the page again every second, formulas are slow.
export default React.memo(LatexText);