import { normalizePayee } from './cleanDescription'

// One place to extend the keyword suggestions. `incomeOnly` rules are skipped
// for expense rows. Add keywords to an existing bucket or add a bucket here.
export const CATEGORY_RULES = [
  {
    category: 'Salary',
    incomeOnly: true,
    keywords: ['salary', 'payroll'],
  },
  {
    category: 'Freelance',
    incomeOnly: true,
    keywords: ['freelance', 'invoice', 'client payment'],
  },
  {
    category: 'Food',
    keywords: [
      'swiggy', 'zomato', 'dominos', 'kfc', 'mcdonald', 'bakery', 'hotel',
      'restaurant', 'cafe', 'tea', 'juice', 'coffee', 'grocery', 'pizza',
      'food', 'bigbasket', 'blinkit', 'dinner', 'lunch',
    ],
  },
  {
    category: 'Transport',
    keywords: [
      'metro card recharge', 'uber', 'ola', 'rapido', 'irctc', 'redbus',
      'metro', 'petrol', 'fuel', 'diesel', 'taxi', 'cab', 'bus', 'train',
      'flight', 'parking', 'toll',
    ],
  },
  {
    category: 'Shopping',
    keywords: [
      'amazon', 'flipkart', 'myntra', 'meesho', 'supermarket', 'mart',
      'store', 'mall', 'shopping', 'clothes',
    ],
  },
  {
    category: 'Bills',
    keywords: [
      'vi recharge', 'vodafone', 'jio', 'airtel', 'bsnl', 'electricity',
      'tneb', 'recharge', 'broadband', 'internet', 'gas bill', 'water bill',
      'insurance', 'rent', 'bill', 'emi', 'loan',
    ],
  },
  {
    category: 'Entertainment',
    keywords: [
      'netflix', 'spotify', 'hotstar', 'bookmyshow', 'cinema', 'movie',
      'concert', 'game',
    ],
  },
]

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const hasKeyword = (haystack, keyword) => {
  const pattern = escapeRegExp(keyword).replace(/ /g, '\\s+')
  return new RegExp(`(^|\\W)${pattern}(\\W|$)`).test(haystack)
}

// Most specific match wins: multi-word phrases first, then the longest keyword.
// Returns a category name, or null when nothing matches.
export function categorizeByRules(cleanedDescription, type = '') {
  const text = normalizePayee(cleanedDescription)
  if (!text) return null
  const income = String(type || '').trim().toLowerCase() === 'income'

  const matches = []
  CATEGORY_RULES.forEach((rule) => {
    if (rule.incomeOnly && !income) return
    rule.keywords.forEach((keyword) => {
      if (!hasKeyword(text, keyword)) return
      matches.push({
        category: rule.category,
        keyword,
        words: keyword.split(/\s+/).length,
      })
    })
  })

  if (!matches.length) return null
  matches.sort((a, b) => b.words - a.words || b.keyword.length - a.keyword.length)
  return matches[0].category
}
