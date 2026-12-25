// Shows an actor as a picture of itself. Glass is worked out anew for every copy in every frame; the picture is
// taken once, and the copies share it.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';

const LASTS = 1000;             // ms: after a change inside, the old picture stays up to this long

export const Snapshot = GObject.registerClass(
class MacMotionSnapshot extends Clutter.Effect {
    /** The picture covers one display: {index, width, height}. */
    _init({index, width, height}) {
        super._init();
        this._size = [width, height];
        this._scale = global.display.get_monitor_scale(index);
        this._takenAt = 0;
        this._later = 0;
    }

    /** Takes a new picture right away. */
    refresh() {
        this._takenAt = 0;
        this.actor?.queue_redraw();
    }

    vfunc_paint_node(node, _context, flags) {
        const [width, height] = this._size;
        const age = (GLib.get_monotonic_time() - this._takenAt) / 1000;
        if (!this._takenAt || (this._changed && age >= LASTS)) {
            const {framebuffer, pipeline} = this._picture ??= this._create();
            const layer = Clutter.LayerNode.new_to_framebuffer(framebuffer, pipeline);
            layer.add_child(new Clutter.ActorNode(this.actor, 255));
            node.add_child(layer);
            this._takenAt = GLib.get_monotonic_time();
            this._changed = false;
        } else if (flags & Clutter.EffectPaintFlags.ACTOR_DIRTY) {
            this._changed = true;
            this._later ||= GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(1, LASTS - age), () => {
                this._later = 0;
                this.actor?.queue_redraw();
                return GLib.SOURCE_REMOVE;
            });
        }
        const opacity = this.actor.get_paint_opacity() / 255;
        const color = new Cogl.Color();
        color.init_from_4f(opacity, opacity, opacity, opacity);
        this._picture.pipeline.set_color(color);
        const shown = new Clutter.PipelineNode(this._picture.pipeline);
        shown.add_rectangle(new Clutter.ActorBox({x1: 0, y1: 0, x2: width, y2: height}));
        node.add_child(shown);
    }

    _create() {
        const [width, height] = this._size;
        const context = global.stage.context.get_backend().get_cogl_context();
        const texture = Cogl.Texture2D.new_with_size(context, Math.round(width * this._scale), Math.round(height * this._scale));
        const framebuffer = Cogl.Offscreen.new_with_texture(texture);
        framebuffer.allocate();
        framebuffer.set_modelview_matrix(new Graphene.Matrix().init_identity());
        framebuffer.orthographic(0, 0, width, height, -1, 1);
        const pipeline = Cogl.Pipeline.new(context);
        pipeline.set_layer_texture(0, texture);
        // Smaller versions of the picture keep the previews of the desktops smooth.
        pipeline.set_layer_filters(0, Cogl.PipelineFilter.LINEAR_MIPMAP_LINEAR, Cogl.PipelineFilter.LINEAR);
        pipeline.set_layer_wrap_mode(0, Cogl.PipelineWrapMode.CLAMP_TO_EDGE);
        return {framebuffer, pipeline};
    }

    vfunc_set_actor(actor) {
        if (!actor) {
            if (this._later)
                GLib.source_remove(this._later);
            this._later = 0;
            this._takenAt = 0;
            this._picture = null;
        }
        super.vfunc_set_actor(actor);
    }
});
