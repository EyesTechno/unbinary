import java.io.File;
import java.io.PrintStream;
import java.time.Instant;
import java.util.Date;
import org.apache.poi.hpsf.DocumentSummaryInformation;
import org.apache.poi.hpsf.PropertySetFactory;
import org.apache.poi.hpsf.SummaryInformation;
import org.apache.poi.hssf.usermodel.HSSFWorkbook;
import org.apache.poi.hwpf.HWPFDocument;
import org.apache.poi.poifs.filesystem.POIFSFileSystem;
import org.apache.poi.ss.usermodel.CellType;

// Prints what Apache POI finds in an old Office file, for the other scripts: the kind of line, a place and the text.
class OldOffice {
    static PrintStream out;

    public static void main(String[] args) throws Exception {
        out = new PrintStream(System.out, false, "UTF-8");
        try (var file = new POIFSFileSystem(new File(args[0]), true)) {
            properties(file);
            if (args[0].matches("(?i).*\\.xl[st]")) formulas(new HSSFWorkbook(file));
            if (args[0].matches("(?i).*\\.do[ct]")) text(new HWPFDocument(file.getRoot()));
        }
        out.flush();
    }

    static void properties(POIFSFileSystem file) throws Exception {
        try {
            var root = file.getRoot();
            if (root.hasEntryCaseInsensitive(SummaryInformation.DEFAULT_STREAM_NAME)) {
                var summary = (SummaryInformation) PropertySetFactory.create(root, SummaryInformation.DEFAULT_STREAM_NAME);
                print("property", "Title", summary.getTitle());
                print("property", "Subject", summary.getSubject());
                print("property", "Author", summary.getAuthor());
                print("property", "Keywords", summary.getKeywords());
                print("property", "Description", summary.getComments());
            }
            if (root.hasEntryCaseInsensitive(DocumentSummaryInformation.DEFAULT_STREAM_NAME)) {
                var more = (DocumentSummaryInformation) PropertySetFactory.create(root, DocumentSummaryInformation.DEFAULT_STREAM_NAME);
                print("property", "Manager", more.getManager());
                print("property", "Company", more.getCompany());
                print("property", "Category", more.getCategory());
                var custom = more.getCustomProperties();
                if (custom != null) for (var name : custom.nameSet()) {
                    var value = custom.get(name);
                    if (value instanceof Date date) value = Instant.ofEpochMilli(date.getTime());
                    if (!(value instanceof byte[])) print("custom", name, value);
                }
            }
        } catch (Exception error) {
            print("property", "failed", error);
        }
    }

    // Paragraphs and the parts of them with the same format, with where they start and end.
    static void text(HWPFDocument document) {
        var all = document.getOverallRange();
        var styles = document.getStyleSheet();
        for (int index = 0; index < styles.numStyles(); index++) {
            var style = styles.getStyleDescription(index);
            if (style != null) print("style", String.valueOf(index), style.getBaseStyle());
        }
        print("text", "", all.text());
        for (int index = 0; index < all.numParagraphs(); index++) {
            var paragraph = all.getParagraph(index);
            var facts = new StringBuilder().append(paragraph.getStartOffset()).append(' ').append(paragraph.getEndOffset());
            facts.append(' ').append(paragraph.isInTable() ? Math.max(1, paragraph.getTableLevel()) : 0);
            facts.append(' ').append(paragraph.isTableRowEnd() ? 1 : 0);
            facts.append(' ').append(paragraph.isEmbeddedCellMark() ? 1 : 0);
            facts.append(' ').append(paragraph.getIlfo()).append(' ').append(paragraph.getIlvl());
            print("paragraph", facts.toString(), paragraph.getStyleIndex());
        }
        for (int index = 0; index < all.numCharacterRuns(); index++) {
            var run = all.getCharacterRun(index);
            var facts = new StringBuilder().append(run.getStartOffset()).append(' ').append(run.getEndOffset());
            facts.append(run.isMarkedDeleted() ? " deleted" : run.isMarkedInserted() ? " inserted" : " -");
            facts.append(run.isSpecialCharacter() ? " special" : " -").append(run.isData() ? " data" : " -");
            if (run.isSymbol()) facts.append(' ').append(String.format("%04X", (int) run.getSymbolCharacter())).append(' ').append(run.getSymbolFont().getMainFontName());
            print("run", facts.toString(), "");
        }
    }

    static void formulas(HSSFWorkbook book) {
        var names = book.getAllNames();
        for (int index = 0; index < names.size(); index++) {
            String text;
            try {
                text = names.get(index).getRefersToFormula();
            } catch (RuntimeException error) {
                text = "";
            }
            print("name", String.valueOf(index), text);
        }
        for (int index = 0; index < book.getNumberOfSheets(); index++) {
            var sheet = book.getSheetAt(index);
            print("sheet", String.valueOf(index), book.getSheetName(index));
            if (sheet.getProtect()) print(String.valueOf(index), "protected", sheet.getPassword() == 0 ? "without a password" : "with a password");
            for (var row : sheet) for (var cell : row) {
                if (cell.getCellType() != CellType.FORMULA) continue;
                String text;
                try {
                    text = cell.isPartOfArrayFormulaGroup() ? "{=" + cell.getCellFormula() + "}" : "=" + cell.getCellFormula();
                } catch (RuntimeException error) {
                    text = "failed: " + error;
                }
                print(String.valueOf(index), cell.getAddress().toString(), text);
            }
        }
    }

    static void print(String kind, String place, Object text) {
        if (text != null) out.println(escape(kind) + "\t" + escape(place) + "\t" + escape(text.toString()));
    }

    static String escape(String text) {
        return text.replace("\\", "\\\\").replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t");
    }
}
