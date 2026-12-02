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

type mockQConnectKnowledgeBaseClient struct {
	mock.Mock
}

func (m *mockQConnectKnowledgeBaseClient) ListKnowledgeBases(ctx context.Context, params *qconnect.ListKnowledgeBasesInput,
	_ ...func(*qconnect.Options)) (*qconnect.ListKnowledgeBasesOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*qconnect.ListKnowledgeBasesOutput), args.Error(1)
}

func (m *mockQConnectKnowledgeBaseClient) DeleteKnowledgeBase(ctx context.Context, params *qconnect.DeleteKnowledgeBaseInput,
	_ ...func(*qconnect.Options)) (*qconnect.DeleteKnowledgeBaseOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*qconnect.DeleteKnowledgeBaseOutput), args.Error(1)
}

func Test_Mock_QConnectKnowledgeBase_ListAndRemove(t *testing.T) {
	a := assert.New(t)
	svc := new(mockQConnectKnowledgeBaseClient)

	svc.On("ListKnowledgeBases", mock.Anything, mock.Anything).Return(&qconnect.ListKnowledgeBasesOutput{
		KnowledgeBaseSummaries: []qconnecttypes.KnowledgeBaseSummary{{
			KnowledgeBaseId:   ptr.String("kb1"),
			Name:              ptr.String("amazon-connect-x"),
			KnowledgeBaseType: qconnecttypes.KnowledgeBaseTypeMessageTemplates,
			Status:            qconnecttypes.KnowledgeBaseStatusActive,
			Tags:              map[string]string{"Environment": "test"},
		}},
	}, nil)
	svc.On("DeleteKnowledgeBase", mock.Anything, &qconnect.DeleteKnowledgeBaseInput{KnowledgeBaseId: ptr.String("kb1")}).
		Return(&qconnect.DeleteKnowledgeBaseOutput{}, nil)

	lister := QConnectKnowledgeBaseLister{mockSvc: svc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	kb := resources[0].(*QConnectKnowledgeBase)
	a.Equal("amazon-connect-x", kb.String())
	a.Equal("MESSAGE_TEMPLATES", kb.Properties().Get("Type"))
	a.Equal("test", kb.Properties().Get("tag:Environment"))
	a.Nil(kb.Remove(context.TODO()))
	svc.AssertExpectations(t)
}

func Test_QConnectKnowledgeBase_Filter(t *testing.T) {
	a := assert.New(t)
	a.NotNil((&QConnectKnowledgeBase{Status: string(qconnecttypes.KnowledgeBaseStatusDeleteInProgress)}).Filter())
	a.NotNil((&QConnectKnowledgeBase{Status: string(qconnecttypes.KnowledgeBaseStatusDeleted)}).Filter())
	a.NotNil((&QConnectKnowledgeBase{Status: string(qconnecttypes.KnowledgeBaseStatusCreateInProgress)}).Filter())
	a.Nil((&QConnectKnowledgeBase{Status: string(qconnecttypes.KnowledgeBaseStatusDeleteFailed)}).Filter())
}

func Test_QConnectKnowledgeBase_String(t *testing.T) {
	a := assert.New(t)
	a.Equal("kb1", (&QConnectKnowledgeBase{ID: ptr.String("kb1")}).String())
}
