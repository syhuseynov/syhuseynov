/*
  QUIZZES
  -------
  Answers live in this file, which students can't see (only the questions are sent to them).

  Each quiz needs a short id (letters, numbers, dashes). The quiz link is:
    https://syhuseynov.vercel.app/quiz?id=THE-ID

  Question types:
    { type: "choice", text: "...", options: ["a", "b", "c"], answer: 1 }   // answer = position, starting from 0
    { type: "text",   text: "...", answer: ["went", "had gone"] }         // any of these counts as correct (not case-sensitive)
    { type: "text",   text: "..." }                                       // no answer: you mark it yourself on the results page

  Options:
    open: false       -> students can't take it any more (results stay)
    showScore: false  -> students don't see their score after sending
*/

export const QUIZZES = {
  "b1-past-tenses": {
    title: "B1 Quiz: Past Simple or Present Perfect?",
    description: "Six short questions. Choose the best answer or type the missing word.",
    open: true,
    showScore: true,
    questions: [
      {
        type: "choice",
        text: "I ___ to London three times so far.",
        options: ["went", "have been", "was going", "had gone"],
        answer: 1
      },
      {
        type: "choice",
        text: "She ___ her keys yesterday, so she couldn't get in.",
        options: ["has lost", "loses", "lost", "has been losing"],
        answer: 2
      },
      {
        type: "choice",
        text: "___ you ever ___ sushi?",
        options: ["Did / eat", "Have / eaten", "Were / eating", "Do / eat"],
        answer: 1
      },
      {
        type: "choice",
        text: "We ___ in this flat since 2019.",
        options: ["live", "lived", "are living", "have lived"],
        answer: 3
      },
      {
        type: "text",
        text: "Complete with the past simple of 'buy': Last week my brother ___ a new phone.",
        answer: ["bought"]
      },
      {
        type: "text",
        text: "Write one sentence about something you have never done."
      }
    ]
  }
};
