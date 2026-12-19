'use strict';
const norm=s=>s.normalize('NFKC').replace(/[\p{Cf}\u200b-\u200f]/gu,'').toLowerCase();
// Common links, emails, and phone-like strings, including non-Latin decimal digits.
function blockedContact(text){
 const s=norm(text);
 return /(?:https?\s*[:：]|www\s*[.。]|\b[a-z0-9][a-z0-9.-]*[.。．][a-z]{2,24}\b|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}|(?:\p{Nd}[\s().+\-–]*){8,})/iu.test(s);
}
// High-confidence pattern is only a risk indicator; request human review.
// Ordinary discussion, recovery and news about drugs should not be banned.
function illegalSolicitation(text){
 const s=norm(text);
 const intent=/(?:\b(?:i\s+(?:am\s+)?sell(?:ing)?|for\s+sale|buy\s+from\s+me|dm\s+to\s+buy|order\s+from\s+me|selling|delivery\s+available)\b|للبيع|أبيع|بيع\s+مخدرات|বিক্রি\s+করি|বিক্রি\s+হবে|কিনতে\s+চান)/iu;
 const drug=/(?:\b(?:cocaine|heroin|methamphetamine|fentanyl|ecstasy|mdma|illegal\s+drugs|crack\s+cocaine)\b|كوكايين|هيروين|مخدرات|কোকেন|হেরোইন|মাদক|ইয়াবা|ইয়াবা)/iu;
 return s.length<=500&&intent.test(s)&&drug.test(s);
}
function interests(input){
 if(!Array.isArray(input))return [];
 return [...new Set(input.slice(0,8).filter(s=>typeof s==='string').map(s=>norm(s).trim().replace(/\s+/g,' ')).filter(s=>s.length>=2&&s.length<=32&&!blockedContact(s)&&/^[\p{L}\p{M}\p{N} .&'_-]+$/u.test(s)))].slice(0,5);
}
module.exports={norm,blockedContact,illegalSolicitation,interests};
