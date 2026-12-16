export interface DictionaryStatus {
  dir: string
  dictionaries: Array<{
    name: string
    author: string
    description: string
    wordCount: number
    format: 'stardict' | 'mdx'
    file: string
  }>
  totalWords: number
  errors: Array<{ file: string; message: string }>
  loading: boolean
}

export interface DictionaryLookupResult {
  query: string
  entries: Array<{ dictionary: string; word: string; definition: string }>
  suggestions: string[]
}
