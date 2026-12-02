package resources

import (
	"context"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"

	"github.com/aws/aws-sdk-go-v2/service/qconnect"
	qconnecttypes "github.com/aws/aws-sdk-go-v2/service/qconnect/types"
)

type mockQConnectAssistantClient struct {
	mock.Mock
}

func (m *mockQConnectAssistantClient) ListAssistants(ctx context.Context, params *qconnect.ListAssistantsInput,
	_ ...func(*qconnect.Options)) (*qconnect.ListAssistantsOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*qconnect.ListAssistantsOutput), args.Error(1)
}

func (m *mockQConnectAssistantClient) DeleteAssistant(ctx context.Context, params *qconnect.DeleteAssistantInput,
	_ ...func(*qconnect.Options)) (*qconnect.DeleteAssistantOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*qconnect.DeleteAssistantOutput), args.Error(1)
}

func Test_Mock_QConnectAssistant_ListAndRemove(t *testing.T) {
	a := assert.New(t)
	svc := new(mockQConnectAssistantClient)

	svc.On("ListAssistants", mock.Anything, mock.Anything).Return(&qconnect.ListAssistantsOutput{
		AssistantSummaries: []qconnecttypes.AssistantSummary{{
			AssistantId: ptr.String("as1"),
			Name:        ptr.String("my-assistant"),
			Type:        qconnecttypes.AssistantTypeAgent,
			Status:      qconnecttypes.AssistantStatusActive,
		}},
	}, nil)
	svc.On("DeleteAssistant", mock.Anything, &qconnect.DeleteAssistantInput{AssistantId: ptr.String("as1")}).
		Return(&qconnect.DeleteAssistantOutput{}, nil)

	lister := QConnectAssistantLister{mockSvc: svc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	assistant := resources[0].(*QConnectAssistant)
	a.Equal("my-assistant", assistant.String())
	a.Equal("AGENT", assistant.Properties().Get("Type"))
	a.Nil(assistant.Remove(context.TODO()))
	svc.AssertExpectations(t)
}

func Test_QConnectAssistant_Filter(t *testing.T) {
	a := assert.New(t)
	a.NotNil((&QConnectAssistant{Status: string(qconnecttypes.AssistantStatusDeleteInProgress)}).Filter())
	a.NotNil((&QConnectAssistant{Status: string(qconnecttypes.AssistantStatusCreateInProgress)}).Filter())
	a.Nil((&QConnectAssistant{Status: string(qconnecttypes.AssistantStatusCreateFailed)}).Filter())
}

func Test_QConnectAssistant_String(t *testing.T) {
	a := assert.New(t)
	a.Equal("as1", (&QConnectAssistant{ID: ptr.String("as1")}).String())
}
