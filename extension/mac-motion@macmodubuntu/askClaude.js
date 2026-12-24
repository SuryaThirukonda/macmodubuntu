// Talks to the `claude` command that is already on the computer, using the person's own sign-in.
// Only the typed question is sent. It gets no tools, reads no files, and saves no conversation.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const MODEL = 'sonnet';
const STYLE = 'You answer inside a small desktop search panel. Be direct and correct. ' +
    'Use at most 80 words of plain text, with no Markdown, unless asked for more.';

function command() {
    const own = GLib.getenv('MM_ASK_COMMAND');
    const usual = `${GLib.get_home_dir()}/.local/bin/claude`;
    return own || GLib.find_program_in_path('claude') || (GLib.file_test(usual, GLib.FileTest.IS_EXECUTABLE) ? usual : null);
}

export class Conversation {
    /** onText(soFar) while the answer arrives, onDone() when complete, onError(message) if it fails. */
    constructor({onText, onDone, onError}) {
        Object.assign(this, {onText, onDone, onError});
        this._process = null;
        this._cancel = new Gio.Cancellable();
    }

    ask(question) {
        this._text = '';
        if (!this._process && !this._start())
            return;
        const line = JSON.stringify({type: 'user', message: {role: 'user', content: [{type: 'text', text: question}]}});
        this._input.write_all_async(new TextEncoder().encode(`${line}\n`), GLib.PRIORITY_DEFAULT, this._cancel, (stream, result) => {
            try {
                stream.write_all_finish(result);
            } catch {
                // The reader below reports why the command stopped.
            }
        });
    }

    close() {
        this._cancel.cancel();
        this._process?.force_exit();
        this._process = null;
    }

    _start() {
        const claude = command();
        if (!claude) {
            this.onError('Claude Code is not installed, so there is nothing to ask yet.');
            return false;
        }
        const launcher = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
        });
        launcher.set_cwd(GLib.get_tmp_dir());
        this._process = launcher.spawnv([claude, '--print', '--input-format', 'stream-json', '--output-format', 'stream-json',
            '--include-partial-messages', '--verbose', '--model', MODEL, '--system-prompt', STYLE,
            '--safe-mode', '--tools', '', '--strict-mcp-config', '--no-session-persistence']);
        this._input = this._process.get_stdin_pipe();
        this._read(new Gio.DataInputStream({base_stream: this._process.get_stdout_pipe()}));
        return true;
    }

    _read(stream) {
        stream.read_line_async(GLib.PRIORITY_DEFAULT, this._cancel, (_s, result) => {
            let line;
            try {
                [line] = stream.read_line_finish_utf8(result);
            } catch {
                return;               // closed by us
            }
            if (line === null) {
                this._process = null;
                if (!this._finished)
                    this.onError('Claude stopped before answering. Try again.');
                return;
            }
            this._handle(line);
            this._read(stream);
        });
    }

    _handle(line) {
        let message;
        try {
            message = JSON.parse(line);
        } catch {
            return;
        }
        const {type, event} = message;
        if (type === 'stream_event' && event?.type === 'message_start') {
            this._finished = false;
        } else if (type === 'stream_event' && event?.delta?.type === 'text_delta') {
            this._text += event.delta.text;
            this.onText(this._text);
        } else if (type === 'result') {
            this._finished = true;
            if (!message.is_error)
                this.onDone();
            else if (/log(ged)? ?in|authenticat|sign/i.test(message.result ?? ''))
                this.onError('Claude is signed out. Run “claude auth login” in a terminal, then ask again.');
            else
                this.onError(message.result || 'Claude could not answer that. Try again.');
        }
    }
}
