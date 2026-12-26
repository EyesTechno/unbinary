"""What unbinary says about the merged cells of a table, which is the same for all the documents."""


def show(rows):
    """The lines of a table. Each cell is (start, end, if it is part of the one above, text), with its columns in the file."""
    widest = max(rows, key=len, default=[])
    for cells in rows:
        # The columns are the cells of the widest row, by their middles.
        middles = [(start + end) / 2 for start, end, *_ in widest] if len(cells) < len(widest) else []
        shown = []
        for start, end, is_below, text in cells:
            columns = sum(start < middle < end for middle in middles)
            merged = (f"[{columns} columns]" if columns > 1 else "") + ("[merged above]" if is_below else "")
            shown.append(" ".join(filter(None, (merged, text))))
        yield "| " + " | ".join(shown) + " |"
