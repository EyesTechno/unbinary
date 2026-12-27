import java.io.File;
import java.io.PrintStream;
import java.util.ArrayList;
import java.util.List;
import org.apache.poi.hslf.usermodel.HSLFGroupShape;
import org.apache.poi.hslf.usermodel.HSLFPictureShape;
import org.apache.poi.hslf.usermodel.HSLFShape;
import org.apache.poi.hslf.usermodel.HSLFSlideShow;
import org.apache.poi.hslf.usermodel.HSLFTable;
import org.apache.poi.hslf.usermodel.HSLFTextParagraph;
import org.apache.poi.hslf.usermodel.HSLFTextShape;
import org.apache.poi.sl.usermodel.TextShape.TextPlaceholder;

// Prints the slides that Apache POI finds in an old PowerPoint file, one line for each paragraph, for powerpoint-old.py.
class OldSlides {
    static PrintStream out;

    public static void main(String[] args) throws Exception {
        out = new PrintStream(System.out, false, "UTF-8");
        try (var show = new HSLFSlideShow(new File(args[0]).toURI().toURL().openStream())) {
            for (var slide : show.getSlides()) {
                print("slide", slide.isHidden() ? "hidden" : "", "");
                boolean hasTitle = false;
                for (var shape : flat(slide.getShapes())) hasTitle |= shape(shape, hasTitle);
                if (slide.getNotes() != null) for (var shape : flat(slide.getNotes().getShapes())) notes(shape);
                for (var comment : slide.getComments()) print("comment", comment.getAuthor(), comment.getText());
            }
        }
        out.flush();
    }

    static List<HSLFShape> flat(List<HSLFShape> shapes) {
        var found = new ArrayList<HSLFShape>();
        for (var shape : shapes) {
            if (shape instanceof HSLFGroupShape group && !(shape instanceof HSLFTable)) found.addAll(flat(group.getShapes()));
            else found.add(shape);
        }
        return found;
    }

    // Says if the shape is the title.
    static boolean shape(HSLFShape shape, boolean hasTitle) {
        if (shape instanceof HSLFTable table) {
            for (int row = 0; row < table.getNumberOfRows(); row++) {
                var cells = new ArrayList<String>();
                for (int column = 0; column < table.getNumberOfColumns(); column++) {
                    var cell = table.getCell(row, column);
                    if (cell != null) cells.add(String.join("\r", lines(cell)));
                }
                print("row", "", String.join("\t", cells));
            }
        } else if (shape instanceof HSLFPictureShape) print("picture", "", "");
        else if (shape instanceof HSLFTextShape box) {
            boolean isTitle = !hasTitle && isTitle(box) && !box.getText().isBlank();
            print(isTitle ? "title" : "text", "", String.join("\r", lines(box)));
            return isTitle;
        }
        return false;
    }

    // The paragraphs know it also if the text is in the list of slides and not in the shape.
    static boolean isTitle(HSLFTextShape box) {
        return TextPlaceholder.isTitle(box.getTextParagraphs().get(0).getRunType());
    }

    static void notes(HSLFShape shape) {
        if (shape instanceof HSLFTextShape box) print("notes", "", String.join("\r", lines(box)));
    }

    static List<String> lines(HSLFTextShape box) {
        var lines = new ArrayList<String>();
        for (HSLFTextParagraph paragraph : box.getTextParagraphs()) {
            var text = new StringBuilder("  ".repeat(paragraph.getIndentLevel()));
            for (var run : paragraph.getTextRuns()) text.append(run.getRawText().replace("\r", ""));
            lines.add(text.toString());
        }
        return lines;
    }

    static void print(String kind, String place, String text) {
        out.println(kind + "\t" + escape(place) + "\t" + escape(text == null ? "" : text));
    }

    static String escape(String text) {
        return text.replace("\\", "\\\\").replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t");
    }
}
