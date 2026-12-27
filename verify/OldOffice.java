import java.io.File;
import java.io.PrintStream;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.StringJoiner;
import org.apache.poi.hpsf.DocumentSummaryInformation;
import org.apache.poi.hpsf.PropertySetFactory;
import org.apache.poi.hpsf.SummaryInformation;
import org.apache.poi.hssf.usermodel.HSSFWorkbook;
import org.apache.poi.hwpf.HWPFDocument;
import org.apache.poi.hwpf.model.FFData;
import org.apache.poi.hwpf.model.FFDataBase;
import org.apache.poi.hwpf.sprm.CharacterSprmUncompressor;
import org.apache.poi.hwpf.sprm.ParagraphSprmUncompressor;
import org.apache.poi.hwpf.sprm.SprmBuffer;
import org.apache.poi.hwpf.sprm.SprmIterator;
import org.apache.poi.hwpf.sprm.SprmOperation;
import org.apache.poi.hwpf.usermodel.CharacterProperties;
import org.apache.poi.hwpf.usermodel.CharacterRun;
import org.apache.poi.hwpf.usermodel.Paragraph;
import org.apache.poi.hwpf.usermodel.ParagraphProperties;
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
            if (run.isData() && run.text().contains("\1")) print("form", String.valueOf(run.getStartOffset()), choice(document.getDataStream(), run.getPicOffset()));
        }
        try {
            formats(document);
        } catch (Exception error) {
            print("no formats", "", error);
        }
    }

    // What somebody chose in a check box or a list, after the header that all the pictures and forms have.
    static String choice(byte[] data, int place) {
        try {
            int start = place + (data[place + 4] & 255);
            var base = new FFDataBase(data, start);
            if (base.getVersion() != 0xffffffffL && base.getVersion() != -1 || base.getIType() == FFDataBase.ITYPE_TEXT) return null;
            var form = new FFData(data, start);
            int chosen = base.getIRes() == 25 ? form.getDefaultDropDownItemIndex() : base.getIRes();
            if (base.getIType() == FFDataBase.ITYPE_CHCK) return chosen == 1 ? "☒" : "☐";
            return chosen < form.getDropList().length ? form.getDropList()[chosen] : null;
        } catch (RuntimeException error) {
            return null;
        }
    }

    // The formats of each paragraph and of each part of it, and the ones that its styles give.
    @SuppressWarnings("deprecation")
    static void formats(HWPFDocument document) throws Exception {
        var all = document.getOverallRange();
        var styles = document.getStyleSheet();
        var properties = CharacterRun.class.getDeclaredField("_props");
        properties.setAccessible(true);
        var changesOf = Paragraph.class.getDeclaredField("_papx");
        changesOf.setAccessible(true);
        for (int index = 0; index < styles.numStyles(); index++) {
            var style = styles.getStyleDescription(index);
            if (style != null) print("style name", String.valueOf(index), style.getName());
        }
        for (int index = 0; index < all.numParagraphs(); index++) {
            var paragraph = all.getParagraph(index);
            int id = paragraph.getStyleIndex();
            var place = paragraph.getStartOffset() + " " + paragraph.getEndOffset() + " ";
            // In lists, POI mixes these with the ones of the list.
            var ofStyle = styles.getParagraphStyle(id);
            var changed = (SprmBuffer) changesOf.get(paragraph);
            var own = changed == null ? ofStyle : ParagraphSprmUncompressor.uncompressPAP(ofStyle, changed.toByteArray(), 2);
            var automatic = new int[2];
            var line = new ArrayList<Integer>();
            for (int style = id; style >= 0 && style != 4095 && styles.getStyleDescription(style) != null && line.size() < 20; style = styles.getStyleDescription(style).getBaseStyle()) line.add(0, style);
            for (int style : line) if (styles.getPAPX(style) != null) automatic(styles.getPAPX(style), automatic);
            var space = automatic.clone();
            if (changed != null) automatic(changed.toByteArray(), space);
            print("paragraph format", place + "own", paragraphFormat(own) + "|automatic=" + Arrays.toString(space));
            print("paragraph format", place + "style", paragraphFormat(ofStyle) + "|automatic=" + Arrays.toString(automatic));
            for (int part = 0; part < paragraph.numCharacterRuns(); part++) {
                var run = paragraph.getCharacterRun(part);
                var base = styles.getCharacterStyle(id);
                var words = (CharacterProperties) properties.get(run);
                var family = new ArrayList<byte[]>();
                int named = words.getIstd();
                for (int style = named, steps = 0; style != 4095 && style != 10 && steps < 20 && styles.getStyleDescription(style) != null; steps++) {
                    if (styles.getCHPX(style) != null) family.add(0, styles.getCHPX(style));
                    style = styles.getStyleDescription(style).getBaseStyle();
                }
                for (var changes : family) base = CharacterSprmUncompressor.uncompressCHP(base, changes, 0);
                place = run.getStartOffset() + " " + run.getEndOffset() + " " + named + " ";
                print("run format", place + "own", wordsFormat(words, document));
                print("run format", place + "style", wordsFormat(base, document));
            }
        }
        var range = document.getRange();
        for (int index = 0; index < range.numSections(); index++) {
            var section = range.getSection(index);
            var sizes = new int[] {section.getPageWidth(), section.getPageHeight(), section.getMarginTop(), section.getMarginBottom(), section.getMarginLeft(), section.getMarginRight(), section.getNumColumns()};
            print("section", section.getStartOffset() + " " + section.getEndOffset(), Arrays.toString(sizes));
        }
    }

    // POI does not say if the space before and after is automatic.
    static void automatic(byte[] changes, int[] found) {
        for (var all = new SprmIterator(changes, 2); all.hasNext();) {
            var change = all.next();
            if (change.getType() == SprmOperation.TYPE_PAP && (change.getOperation() == 0x5B || change.getOperation() == 0x5C)) found[change.getOperation() - 0x5B] = change.getOperand() & 1;
        }
    }

    static String paragraphFormat(ParagraphProperties found) {
        var facts = new StringJoiner("|");
        facts.add("jc=" + found.getJc()).add("bidi=" + found.getFBiDi()).add("left=" + found.getDxaLeft()).add("right=" + found.getDxaRight());
        facts.add("first=" + found.getDxaLeft1()).add("before=" + found.getDyaBefore()).add("after=" + found.getDyaAfter()).add("line=" + found.getLspd().toInt());
        facts.add("next=" + found.getFKeepFollow()).add("together=" + found.getFKeep()).add("page=" + found.getFPageBreakBefore()).add("widow=" + found.getFWidowControl());
        facts.add("level=" + found.getLvl()).add("tabs=" + Arrays.toString(found.getRgdxaTab()));
        return facts.toString();
    }

    static String wordsFormat(CharacterProperties found, HWPFDocument document) {
        var facts = new StringJoiner("|");
        facts.add("bold=" + found.isFBold()).add("italic=" + found.isFItalic()).add("strike=" + found.isFStrike()).add("double_strike=" + found.isFDStrike());
        facts.add("all_caps=" + found.isFCaps()).add("small_caps=" + found.isFSmallCaps()).add("hidden=" + found.isFVanish()).add("outline=" + found.isFOutline());
        facts.add("shadow=" + found.isFShadow()).add("emboss=" + found.isFEmboss()).add("imprint=" + found.isFImprint());
        facts.add("size=" + found.getHps()).add("underline=" + found.getKul()).add("ico=" + found.getIco()).add("cv=" + (found.getCv().isEmpty() ? "" : found.getCv().getValue()));
        facts.add("highlight=" + (found.isFHighlight() ? found.getIcoHighlight() : 0)).add("script=" + found.getIss()).add("spacing=" + found.getDxaSpace()).add("position=" + found.getHpsPos());
        facts.add("ascii=" + font(found.getFtcAscii(), document)).add("eastAsia=" + font(found.getFtcFE(), document)).add("hAnsi=" + font(found.getFtcOther(), document));
        return facts.toString();
    }

    static String font(int index, HWPFDocument document) {
        var fonts = document.getFontTable().getFontNames();
        return index >= 0 && index < fonts.length ? fonts[index].getMainFontName() : "";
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
