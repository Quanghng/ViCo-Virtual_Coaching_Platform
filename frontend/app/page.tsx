import Link from "next/link";

import { ExampleClip } from "@/app/_components/ExampleClip";
import { SignedInRedirect } from "@/app/_components/SignedInRedirect";
import { buttonClass } from "@/components/Button";

const paths = [
  {
    title: "I want feedback",
    role: "member",
    look: "bg-selected",
    button: "primary",
    action: "Sign up for feedback",
    steps: [
      ["Choose a coach", "Read what each coach works on and pick the one you want to hear from."],
      ["Upload a short clip", "Up to 60 seconds, filmed on your phone or already on your computer."],
      ["Watch it back with their notes", "Select a note and the video jumps to that moment. Ask questions in the chat."],
    ],
  },
  {
    title: "I give feedback",
    role: "coach",
    look: "cobalt",
    button: "secondary",
    action: "Sign up to coach",
    steps: [
      ["Say what you coach", "Your profile is what members read when they choose. We approve each coach before they appear."],
      ["Watch at your own pace", "Slow the clip down to a quarter speed and stop where something matters."],
      ["Pin notes to the moment", "Write a note at the current time, add your overall feedback and keep talking in the chat."],
    ],
  },
] as const;

export default function LandingPage() {
  return (
    <main>
      <SignedInRedirect />

      <section className="cobalt">
        <div className="mx-auto grid w-full max-w-screen-2xl items-end gap-8 px-4 pt-10 sm:px-8 sm:pt-14 xl:grid-cols-[minmax(0,1fr)_26rem]">
          <h1 className="text-display font-black">Show your move</h1>
          <div>
            <p className="max-w-xl text-lg sm:text-xl">
              Film a short clip, send it to a coach you choose, and get notes on the exact second they are about.
            </p>
            <div className="mt-6 grid grid-cols-2 gap-3 sm:flex">
              <Link href="/profile?signup=member" className={buttonClass("secondary", "min-h-13")}>I want feedback</Link>
              <Link href="/profile?signup=coach" className={buttonClass("secondary", "min-h-13")}>I give feedback</Link>
            </div>
          </div>
        </div>
      </section>
      <ExampleClip />

      <div className="mt-16 grid sm:mt-24 lg:grid-cols-2">
        {paths.map((path) => (
          <section key={path.role} aria-labelledby={path.role} className={`flex flex-col px-4 py-12 sm:px-8 sm:py-20 xl:px-16 ${path.look}`}>
            <h2 id={path.role} className="text-3xl sm:text-5xl">{path.title}</h2>
            <ol className="my-10 max-w-lg space-y-8">
              {path.steps.map(([title, text], index) => (
                <li key={title} className="grid grid-cols-[3.5rem_minmax(0,1fr)]">
                  <span aria-hidden="true" className="text-4xl font-black font-stretch-expanded">{index + 1}</span>
                  <div>
                    <p className="text-xl font-semibold">{title}</p>
                    <p className="mt-1">{text}</p>
                  </div>
                </li>
              ))}
            </ol>
            <Link href={`/profile?signup=${path.role}`} className={buttonClass(path.button, "mt-auto self-start")}>{path.action}</Link>
          </section>
        ))}
      </div>

      <section aria-labelledby="private" className="mx-auto w-full max-w-screen-2xl px-4 py-16 sm:px-8 sm:py-24">
        <h2 id="private" className="text-3xl sm:text-5xl">You decide who sees it</h2>
        <p className="mt-4 max-w-xl text-lg text-muted">
          A clip you send to a coach can be opened by you, that coach and the ViCo administrators. Nobody else.
          A clip you post to the feed can be watched by everyone signed in to ViCo until you make it private.
        </p>
      </section>
    </main>
  );
}
