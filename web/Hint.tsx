import {InfoCircleOutlined} from "@ant-design/icons";
import {Tooltip} from "antd";

/** What a setting does, for whoever hovers the mark beside its name or reaches it with the keyboard. */
export function Hint({text}: {text: string}) {
	return <Tooltip trigger={["hover", "focus"]} title={text}>
		<InfoCircleOutlined tabIndex={0} aria-label="About this setting" />
	</Tooltip>;
}
