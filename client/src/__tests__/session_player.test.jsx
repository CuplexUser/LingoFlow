import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { SessionPlayer } from "../components/SessionPlayer";
import { api } from "../api";

vi.mock("../components/session/useSessionSpeech", () => ({
  useSessionSpeech: ({ onTranscriptCaptured }) => ({
    speechError: "",
    setSpeechError: () => {},
    supportsSpeech: true,
    supportsRecognition: true,
    isRecording: false,
    isTranscribing: false,
    modelLoading: false,
    modelLoadProgress: 0,
    modelReady: true,
    playAudioUrl: () => {},
    speakText: () => {},
    startPronunciationCheck: () => {
      onTranscriptCaptured(window.MockWorker._nextTranscript);
    },
    stopRecording: () => {},
  }),
}));

test("session player supports retry and reveal flow after repeated mistakes", async () => {
  const user = userEvent.setup();
  render(
    <SessionPlayer
      session={{
        language: "spanish",
        categoryLabel: "Essentials",
        recommendedLevel: "a1",
        questions: [
          {
            id: "q1",
            type: "build_sentence",
            prompt: "Build greeting",
            answer: "Hola amigo",
            acceptedAnswers: [],
            tokens: ["Hola", "adios", "amigo"]
          }
        ]
      }}
      onBack={() => {}}
      onFinish={() => {}}
      onSnapshot={() => {}}
    />
  );

  await user.click(screen.getByRole("button", { name: "adios" }));
  await user.click(screen.getByRole("button", { name: "Check" }));
  expect(screen.getByText("Incorrect. Try again before moving on.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reveal Answer" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Check" }));
  expect(screen.getByRole("button", { name: "Reveal Answer" })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Reveal Answer" }));
  expect(screen.getByText("Answer revealed. Rebuild it and submit.")).toBeInTheDocument();
});

test("session progress stays anchored to the original session length", async () => {
  const user = userEvent.setup();
  render(
    <SessionPlayer
      session={{
        language: "spanish",
        categoryLabel: "Essentials",
        recommendedLevel: "a1",
        questions: [
          {
            id: "q1",
            type: "build_sentence",
            prompt: "Build greeting",
            answer: "Hola amigo",
            acceptedAnswers: [],
            tokens: ["Hola", "adios", "amigo"]
          },
          {
            id: "q2",
            type: "mc_sentence",
            prompt: "Pick thanks",
            answer: "Gracias",
            options: ["Gracias", "Hola"]
          }
        ]
      }}
      onBack={() => {}}
      onFinish={() => {}}
      onSnapshot={() => {}}
    />
  );

  expect(screen.getByText("1/2")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "adios" }));
  await user.click(screen.getByRole("button", { name: "Check" }));
  expect(screen.getByText("1/2")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "adios" }));
  await user.click(screen.getByRole("button", { name: "Hola" }));
  await user.click(screen.getByRole("button", { name: "amigo" }));
  await user.click(screen.getByRole("button", { name: "Check" }));

  expect(await screen.findByText("Pick thanks")).toBeInTheDocument();
  expect(screen.getByText("2/2")).toBeInTheDocument();
});

test("pronunciation accepts close transcripts", async () => {
  const user = userEvent.setup();
  const onFinish = vi.fn();

  window.MockWorker._nextTranscript = "I relax by reading bokks";

  render(
    <SessionPlayer
      session={{
        language: "english",
        categoryLabel: "Hobbies",
        recommendedLevel: "a1",
        questions: [
          {
            id: "p1",
            type: "pronunciation",
            prompt: "Say this out loud.",
            answer: "I relax by reading books.",
            acceptedAnswers: ["I relax by reading books"]
          }
        ]
      }}
      onBack={() => {}}
      onFinish={onFinish}
      onSnapshot={() => {}}
    />
  );

  await user.click(screen.getByRole("button", { name: "Start Pronunciation Check" }));

  // Wait for the mock worker to deliver the transcript and enable the Check button
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Check" })).not.toBeDisabled(),
    { timeout: 2000 }
  );

  await user.click(screen.getByRole("button", { name: "Check" }));

  await waitFor(() => expect(onFinish).toHaveBeenCalledWith(
    expect.objectContaining({ score: 1, maxScore: 1 })
  ), { timeout: 2000 });
});

test("practice speak accepts close transcripts", async () => {
  const user = userEvent.setup();
  const onFinish = vi.fn();

  window.MockWorker._nextTranscript = "I read bokks";

  render(
    <SessionPlayer
      session={{
        language: "english",
        categoryLabel: "Practice",
        recommendedLevel: "a1",
        questions: [
          {
            id: "ps1",
            type: "practice_speak",
            prompt: "Pronounce the phrase.",
            answer: "I read books.",
            acceptedAnswers: ["I read books"]
          }
        ]
      }}
      onBack={() => {}}
      onFinish={onFinish}
      onSnapshot={() => {}}
    />
  );

  await user.click(screen.getByRole("button", { name: "Start Pronunciation Check" }));

  // Wait for the mock worker to deliver the transcript and enable the Check button
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Check" })).not.toBeDisabled(),
    { timeout: 2000 }
  );

  await user.click(screen.getByRole("button", { name: "Check" }));

  await waitFor(() => expect(onFinish).toHaveBeenCalledWith(
    expect.objectContaining({ score: 1, maxScore: 1 })
  ), { timeout: 2000 });
  expect(onFinish).toHaveBeenCalledWith(
    expect.objectContaining({
      attempts: [
        expect.objectContaining({
          questionId: "ps1",
          textAnswer: "I read bokks"
        })
      ]
    })
  );
});

test("practice listen uses multiple choice selection", async () => {
  const user = userEvent.setup();
  const onFinish = vi.fn();
  render(
    <SessionPlayer
      session={{
        language: "english",
        categoryLabel: "Practice",
        recommendedLevel: "a1",
        questions: [
          {
            id: "pl1",
            type: "practice_listen",
            prompt: "Listen and choose.",
            answer: "I eat fruit.",
            options: ["I eat fruit.", "I read books.", "I play chess.", "I drink tea."]
          }
        ]
      }}
      onBack={() => {}}
      onFinish={onFinish}
      onSnapshot={() => {}}
    />
  );

  await user.click(screen.getByRole("button", { name: "I eat fruit." }));
  await user.click(screen.getByRole("button", { name: "Check" }));

  await waitFor(() => expect(onFinish).toHaveBeenCalledWith(
    expect.objectContaining({ score: 1, maxScore: 1 })
  ), { timeout: 2000 });
});

function clozeSession() {
  return {
    language: "german",
    categoryLabel: "Grammar",
    recommendedLevel: "b1",
    questions: [
      {
        id: "cl1",
        type: "cloze_sentence",
        prompt: "Fill in the blank",
        clozeText: "Je mehr du übst, ____ selbstbewusster wirst du.",
        clozeAnswer: "desto",
        acceptedClozeAnswers: ["umso"],
        clozeOptions: ["desto", "dann", "als", "wie"],
        hints: ["Je … desto: the more … the more."]
      }
    ]
  };
}

test("a cloze gap accepts the other words that fit it", async () => {
  const user = userEvent.setup();
  const onFinish = vi.fn();
  const session = clozeSession();
  // The server keeps accepted words out of the options; one could still arrive from an older API.
  session.questions[0].clozeOptions = ["umso", "dann", "als", "wie"];
  render(<SessionPlayer session={session} onBack={() => {}} onFinish={onFinish} onSnapshot={() => {}} />);

  await user.click(screen.getByRole("button", { name: "umso" }));
  await user.click(screen.getByRole("button", { name: "Check" }));

  await waitFor(() => expect(onFinish).toHaveBeenCalledWith(
    expect.objectContaining({ score: 1, maxScore: 1 })
  ), { timeout: 2000 });
});

test("a wrong cloze pick explains what the gap needs", async () => {
  const user = userEvent.setup();
  render(<SessionPlayer session={clozeSession()} onBack={() => {}} onFinish={() => {}} onSnapshot={() => {}} />);

  await user.click(screen.getByRole("button", { name: "dann" }));
  await user.click(screen.getByRole("button", { name: "Check" }));

  expect(screen.getByText("Incorrect. Try again before moving on.")).toBeInTheDocument();
  expect(screen.getByText("Je … desto: the more … the more.", { selector: ".feedback span" })).toBeInTheDocument();
});

test("a learner can report an exercise with a comment before answering it", async () => {
  const user = userEvent.setup();
  const report = vi.spyOn(api, "reportContent").mockResolvedValue({ ok: true });
  render(<SessionPlayer session={clozeSession()} onBack={() => {}} onFinish={() => {}} onSnapshot={() => {}} />);

  await user.click(screen.getByRole("button", { name: "Report a problem" }));
  const send = screen.getByRole("button", { name: "Send report" });
  expect(send).toBeDisabled();

  await user.click(screen.getByRole("radio", { name: "My answer should be accepted" }));
  // Typing in the comment must not trigger the exercise's keyboard shortcuts.
  await user.type(screen.getByRole("textbox", { name: "Comment (optional)" }), "1 dann fits too");
  await user.click(send);

  expect(report).toHaveBeenCalledWith({
    language: "german",
    itemId: "cl1",
    reason: "several-answers",
    comment: "1 dann fits too"
  });
  expect(await screen.findByText("Thanks. We'll take a look at this exercise.")).toBeInTheDocument();
  expect(screen.queryByText("Incorrect. Try again before moving on.")).not.toBeInTheDocument();
  report.mockRestore();
});

test("the report panel closes without sending on cancel", async () => {
  const user = userEvent.setup();
  const report = vi.spyOn(api, "reportContent").mockResolvedValue({ ok: true });
  render(<SessionPlayer session={clozeSession()} onBack={() => {}} onFinish={() => {}} onSnapshot={() => {}} />);

  await user.click(screen.getByRole("button", { name: "Report a problem" }));
  await user.click(screen.getByRole("radio", { name: "Typo or grammar mistake" }));
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Send report" })).not.toBeInTheDocument();
  });
  expect(report).not.toHaveBeenCalled();
  report.mockRestore();
});

test("keyboard shortcuts select options and submit", async () => {
  const user = userEvent.setup();
  const onFinish = vi.fn();
  render(
    <SessionPlayer
      session={{
        language: "spanish",
        categoryLabel: "Essentials",
        recommendedLevel: "a1",
        questions: [
          {
            id: "k1",
            type: "mc_sentence",
            prompt: "Pick the greeting",
            answer: "Hola",
            options: ["Adios", "Hola", "Gracias", "Por favor"]
          }
        ]
      }}
      onBack={() => {}}
      onFinish={onFinish}
      onSnapshot={() => {}}
    />
  );

  await user.keyboard("2");
  await user.keyboard("{Enter}");

  await waitFor(() => expect(onFinish).toHaveBeenCalledWith(
    expect.objectContaining({ score: 1, maxScore: 1 })
  ), { timeout: 2000 });
});

test("practice words locks correct pairs and finishes when complete", async () => {
  const user = userEvent.setup();
  const onFinish = vi.fn();
  render(
    <SessionPlayer
      session={{
        language: "spanish",
        categoryLabel: "Practice",
        recommendedLevel: "a1",
        questions: [
          {
            id: "pw1",
            type: "practice_words",
            prompt: "Match each word to its translation.",
            pairs: [
              { left: "gato", right: "cat" },
              { left: "perro", right: "dog" }
            ]
          }
        ]
      }}
      onBack={() => {}}
      onFinish={onFinish}
      onSnapshot={() => {}}
    />
  );

  await user.click(screen.getByRole("button", { name: "gato" }));
  await user.click(screen.getByRole("button", { name: "dog" }));
  expect(screen.getByText("Incorrect match. Try again.")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "gato" }));
  await user.click(screen.getByRole("button", { name: "cat" }));
  expect(screen.getByText("Correct match.")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "perro" }));
  await user.click(screen.getByRole("button", { name: "dog" }));

  expect(onFinish).toHaveBeenCalledWith(
    expect.objectContaining({ maxScore: 1 })
  );
});

test("revealed answers complete with zero score for that item", async () => {
  const user = userEvent.setup();
  const onFinish = vi.fn();
  render(
    <SessionPlayer
      session={{
        language: "spanish",
        categoryLabel: "Essentials",
        recommendedLevel: "a1",
        questions: [
          {
            id: "q-reveal",
            type: "build_sentence",
            prompt: "Build greeting",
            answer: "Hola amigo",
            acceptedAnswers: [],
            tokens: ["Hola", "adios", "amigo"]
          }
        ]
      }}
      onBack={() => {}}
      onFinish={onFinish}
      onSnapshot={() => {}}
    />
  );

  await user.click(screen.getByRole("button", { name: "adios" }));
  await user.click(screen.getByRole("button", { name: "Check" }));
  await user.click(screen.getByRole("button", { name: "Check" }));
  await user.click(screen.getByRole("button", { name: "Reveal Answer" }));
  await user.click(screen.getByRole("button", { name: "Check" }));

  await waitFor(() => expect(onFinish).toHaveBeenCalledWith(
    expect.objectContaining({
      score: 0,
      maxScore: 1,
      mistakeQuestionIds: ["q-reveal"],
      attempts: expect.arrayContaining([
        expect.objectContaining({
          questionId: "q-reveal",
          revealed: true
        })
      ])
    })
  ), { timeout: 2000 });
});

test("roleplay hint button falls back to untranslated hint text when English hint is missing", async () => {
  const user = userEvent.setup();
  render(
    <SessionPlayer
      session={{
        language: "russian",
        categoryLabel: "Science & technology",
        recommendedLevel: "a2",
        questions: [
          {
            id: "roleplay-fallback",
            type: "roleplay",
            prompt: "Choose the best response. My screen is frozen.",
            answer: "Перезагрузите устройство и попробуйте снова.",
            hints: [
              "Use an imperative troubleshooting step.",
              "Перезагрузите устройство и попробуйте снова."
            ],
            options: [
              "Это очень интересно.",
              "Перезагрузите устройство и попробуйте снова.",
              "У меня сегодня выходной.",
              "Я люблю научные статьи."
            ]
          }
        ]
      }}
      onBack={() => {}}
      onFinish={() => {}}
      onSnapshot={() => {}}
    />
  );

  await user.click(screen.getByRole("button", { name: "Hint: English Response" }));
  expect(
    screen.getByText("Перезагрузите устройство и попробуйте снова.", { selector: ".hint-chip" })
  ).toBeInTheDocument();
  expect(screen.queryByText("No English hint available.")).not.toBeInTheDocument();
});
